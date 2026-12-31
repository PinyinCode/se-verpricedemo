//+------------------------------------------------------------------+
//| ServerConnector_Demo.mq5                                         |
//| Non-blocking OnTick buffer + batched/coalesced tick flush.       |
//| Auto-syncs symbols from Market Watch without re-selecting hidden.|
//+------------------------------------------------------------------+
#property strict
#property version "1.61"

#include <Trade\Trade.mqh>

input string ServerBaseURL = "https://investforex.onrender.com";
input string ApiKey = "SET_A_LONG_RANDOM_API_KEY";
input string ConsumerId = "mt5-demo-vps";
input int PollSeconds = 3;
input int HeartbeatSeconds = 15;
input bool ShowConnectionComment = true;
input int TodaySignalsLiveSeconds = 15;  // Khi CHI current_rsi doi (tin hieu khong doi): gui lai toi da 1 lan / N giay. Tin hieu moi/mat/doi van gui ngay. 0 = nhu cu
input int UnchangedResendSeconds = 0;    // 0 = chi gui khi du lieu THAY DOI; >0 = gui lai du lieu khong doi moi N giay (keepalive)

// Fast tick buffer & flush controls (de trong = tu lay tu Market Watch)
input bool EnableFastTickPush = true;
input int FastTickMinMs = 900;          // Min interval (ms) between tick flushes per symbol
input int TickFlushIntervalMs = 900;    // Timer tick flush cadence (ms)
input string FastTickSymbols = "";      // De trong = tu dong theo Market Watch (+ _Symbol)

// Account info sync
input bool EnableAccountSync = true;
input int AccountSyncSeconds = 0; // Deprecated: account-info chi gui khi web yeu cau

// Legacy divergence import
input bool EnableLegacyDivergenceImport = false;
input int MaxLegacySignalAgeSeconds = 300;

// Chart candle feed (smart incremental + full snapshot)
input bool EnableChartCandleFeed = true;
input int ChartItemsPerSecond = 2;      // Candle uploads per second (rotating)
input int FullCandleSyncSeconds = 0;     // 0 = tat full sync dinh ky; chi full luc dau va khi phat hien mat du lieu
input int D1FastSeconds = 60;            // 0 = khong gioi han; >0 = toi da 1 lan / N giay moi cap (D1 doi cham, khong can gui lien tuc)
input int M15FastSeconds = 15;           // M15: nen dang chay chi gui toi da 1 lan / N giay moi cap (nen moi + nen vua dong van gui ngay); 0 = tat
input int H1FastSeconds = 60;            // H1 chi cap nhat toi da 1 lan / 60 giay, khong chay lien tuc nhu M15
input int FastCandleBars = 1;           // M15 fast updates: one changed candle per request
input int ChartBarsToSend = 500;
input int D1FastCandleBars = 3;          // D1 bars sent during fast updates
input int D1ChartBarsToSend = 10;        // D1 bars sent during full snapshots
input string FallbackSymbols = "";      // De trong = tu dong theo Market Watch
input string FallbackTimeframes = "M15,H1";

// Commission snapshot sync
input bool EnableCommissionSync = true;
input int CommissionSyncSeconds = 60;
input string CommissionSymbols = "";    // De trong = tu dong theo Market Watch

// Real history sync
input bool EnableRealHistorySync = false;
input int HistorySyncSeconds = 15;
input int HistoryLookbackDays = 7;

ulong g_lastHeartbeat = 0;
ulong g_lastPoll = 0;
ulong g_lastAccountPost = 0;
string g_lastLegacySignature = "";
string g_lastTodayStaticSig = "";
// Ket qua lan goi PublishCandleBatch gan nhat: 0 = KHONG gui request (bo qua / chua du dieu kien), 1 = da gui OK, 2 = da goi request nhung that bai
int    g_candleReqState = 0;
ulong g_lastScanPost = 0;
ulong g_lastScanSent = 0;
ulong g_lastTodaySent = 0;
ulong g_lastAccountSent = 0;
int   g_chartCursor = 0;
ulong g_candleFullMs[];
ulong g_candleRetryMs[];
ulong g_candleFastMs[];
long  g_candleGapFrom[];
string g_candleFullDigests[];
string g_lastScanPayload = "";
ulong  g_lastMwPost = 0;
ulong  g_lastMwSent = 0;
string g_lastMwPayload = "";
string g_lastTodaySignalsPayload = "";
ulong g_lastHistoryPost = 0;
ulong g_lastCommissionPost = 0;
ulong g_lastCommissionSent = 0;
string g_queueCursorName = "DIVSERVER_QUEUE_CURSOR";
string g_lastHistoryDigest = "";
string g_lastChartFeedState = "";
string g_lastCommissionState = "";
string g_lastAccountState = "";

// Connection status comment state
string   g_connStatus      = "INIT";
int      g_lastConnHttp    = 0;
string   g_lastConnMsg     = "Waiting for first sync";
datetime g_lastConnOkTime  = 0;
datetime g_countDayStart   = 0;
ulong    g_tickBatchCount  = 0;
ulong    g_candleBatchCount= 0;

// Prevent overlapping HTTP calls on single-threaded EA
bool  g_netBusy = false;
ulong g_lastTickFlushMs = 0;

// Latest buffered tick per symbol (coalesced in OnTick)
string g_bufSym[];
double g_bufBid[];
double g_bufAsk[];
double g_bufLast[];
ulong  g_bufTimeMsc[];
int    g_bufDigits[];
bool   g_bufDirty[];
ulong  g_bufLastSentMs[];

// Per-(symbol, timeframe) last sent candle digest
string g_candleKeys[];
string g_candleDigests[];
datetime g_candleLastCurrentTime[];
datetime g_candleLastClosedTime[];

string JsonEscape(string s)
{
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\n", " ");
   return s;
}

string JsonValue(string json, string key)
{
   string token = "\"" + key + "\"";
   int p = StringFind(json, token);
   if(p < 0) return "";
   p = StringFind(json, ":", p + StringLen(token));
   if(p < 0) return "";
   p++;
   while(p < StringLen(json) && (StringGetCharacter(json,p)==' ' || StringGetCharacter(json,p)=='\t')) p++;
   if(p >= StringLen(json)) return "";
   if(StringGetCharacter(json,p)=='\"')
   {
      string out = "";
      for(int i = p + 1; i < StringLen(json); i++)
      {
         ushort ch = StringGetCharacter(json, i);
         if(ch == '\\' && i + 1 < StringLen(json))
         {
            ushort nx = StringGetCharacter(json, i + 1);
            if(nx == '"' || nx == '\\') { out += ShortToString(nx); i++; continue; }
         }
         if(ch == '"') return out;
         out += ShortToString(ch);
      }
      return "";
   }
   int e = p;
   while(e < StringLen(json) && StringGetCharacter(json,e)!=',' &&
         StringGetCharacter(json,e)!='}' && StringGetCharacter(json,e)!='\n') e++;
   return StringSubstr(json,p,e-p);
}

string JsonObjectValue(string json, string key)
{
   string token = "\"" + key + "\"";
   int p = StringFind(json, token);
   if(p < 0) return "";
   p = StringFind(json, ":", p + StringLen(token));
   if(p < 0) return "";
   p++;
   while(p < StringLen(json) && (StringGetCharacter(json,p)==' ' ||
         StringGetCharacter(json,p)=='\t' || StringGetCharacter(json,p)=='\r' ||
         StringGetCharacter(json,p)=='\n')) p++;
   if(p >= StringLen(json) || StringGetCharacter(json,p)!='{') return "";
   int depth=0;
   bool inString=false;
   bool escaped=false;
   for(int i=p; i<StringLen(json); i++)
   {
      ushort ch=StringGetCharacter(json,i);
      if(inString)
      {
         if(escaped) escaped=false;
         else if(ch=='\\') escaped=true;
         else if(ch=='"') inString=false;
         continue;
      }
      if(ch=='"') { inString=true; continue; }
      if(ch=='{') depth++;
      else if(ch=='}')
      {
         depth--;
         if(depth==0) return StringSubstr(json,p,i-p+1);
      }
   }
   return "";
}

string TrimUpper(string s)
{
   StringTrimLeft(s);
   StringTrimRight(s);
   StringToUpper(s);
   return s;
}

bool IsSymbolVisibleInMarketWatch(string sym)
{
   string clean = TrimUpper(sym);
   if(clean == "") return false;
   if(clean == TrimUpper(_Symbol)) return true;
   return (SymbolInfoInteger(clean, SYMBOL_SELECT) != 0);
}

void AddUniqueSymbol(string &list[], string sym)
{
   string clean = TrimUpper(sym);
   if(clean == "") return;
   for(int i=0; i<ArraySize(list); i++)
      if(list[i] == clean) return;
   int n = ArraySize(list);
   ArrayResize(list, n+1);
   list[n] = clean;
}

int CollectSymbolsFromCsvOrMarketWatch(string csvList, string &outSyms[], bool includeChartSym=true)
{
   ArrayResize(outSyms, 0);
   if(includeChartSym)
      AddUniqueSymbol(outSyms, _Symbol);

   string trimmedCsv = csvList;
   StringTrimLeft(trimmedCsv);
   StringTrimRight(trimmedCsv);

   if(trimmedCsv != "")
   {
      string parts[];
      int count = StringSplit(trimmedCsv, ',', parts);
      for(int i=0; i<count; i++)
         AddUniqueSymbol(outSyms, parts[i]);
      return ArraySize(outSyms);
   }

   int total = SymbolsTotal(true);
   for(int i=0; i<total; i++)
      AddUniqueSymbol(outSyms, SymbolName(i, true));

   return ArraySize(outSyms);
}

// File va GlobalVariable cua indicator ghi gio theo GMT+7
datetime NowGmt7() { return TimeGMT() + 7*3600; }

void ResetDailyCountersIfNeeded()
{
   datetime now7 = NowGmt7();
   datetime curDayStart = now7 - (now7 % 86400);
   if(g_countDayStart != curDayStart)
   {
      g_countDayStart = curDayStart;
      g_tickBatchCount = 0;
      g_candleBatchCount = 0;
   }
}

void RenderConnectionComment()
{
   if(!ShowConnectionComment) return;

   ResetDailyCountersIfNeeded();

   bool mt5Conn = (bool)TerminalInfoInteger(TERMINAL_CONNECTED);
   string okTimeStr = (g_lastConnOkTime > 0)
      ? TimeToString(g_lastConnOkTime, TIME_DATE|TIME_SECONDS)
      : "Chua co";

   string statusLabel = g_connStatus;
   if(!mt5Conn && statusLabel == "ONLINE")
      statusLabel = "MT5 DISCONNECTED";

   string txt =
      "=== SERVER CONNECTOR v1.61 ===\n" +
      StringFormat("Trang thai : %s (MT5:%s | HTTP:%d)\n",
                   statusLabel, mt5Conn ? "OK" : "MAT KET NOI", g_lastConnHttp) +
      StringFormat("Consumer   : %s | Server: %s\n", ConsumerId, ServerBaseURL) +
      StringFormat("Chi tiet   : %s\n", g_lastConnMsg) +
      StringFormat("Dong bo OK : %s (GMT+7) | Ticks:%I64u | Candles:%I64u (Reset 00h GMT+7)",
                   okTimeStr, g_tickBatchCount, g_candleBatchCount);

   Comment(txt);
}

bool HttpRequest(string method,string path,string body,string &response,int &status,int timeoutMs=2500,bool allowWhenBusy=false)
{
   if(g_netBusy && !allowWhenBusy) return false;
   g_netBusy = true;

   char data[], result[];
   string headers = "X-API-Key: " + ApiKey + "\r\nContent-Type: application/json\r\nConnection: keep-alive\r\n";
   string url = ServerBaseURL + path;
   if(body != "")
   {
      StringToCharArray(body,data,0,WHOLE_ARRAY,CP_UTF8);
      int n=ArraySize(data);
      if(n>0 && data[n-1]==0) ArrayResize(data,n-1);
   }
   else ArrayResize(data,0);

   string responseHeaders;
   ResetLastError();
   status = WebRequest(method,url,headers,timeoutMs,data,result,responseHeaders);
   g_netBusy = false;
   g_lastConnHttp = status;

   if(status == -1)
   {
      int err = GetLastError();
      g_connStatus = "NET ERR";
      g_lastConnMsg = StringFormat("WebRequest err=%d (%s)", err, path);
      RenderConnectionComment();
      Print("[SERVER] WebRequest failed: err=",err," url=",url,
            ". Add server URL to MT5 Tools > Options > Expert Advisors > Allow WebRequest.");
      response="";
      return false;
   }
   response=CharArrayToString(result,0,-1,CP_UTF8);
   if(status>=200 && status<300)
   {
      g_connStatus = "ONLINE";
      g_lastConnOkTime = NowGmt7();
      g_lastConnMsg = StringFormat("OK %s %s (HTTP %d)", method, path, status);
      RenderConnectionComment();
      return true;
   }

   g_connStatus = "HTTP ERR";
   g_lastConnMsg = StringFormat("HTTP %d on %s", status, path);
   RenderConnectionComment();
   return false;
}

// Hen gio theo dong ho may, van chay khi thi truong khong co bao gia moi
bool Due(ulong lastMs, int seconds)
{
   return lastMs == 0 || GetTickCount64() - lastMs >= (ulong)seconds * 1000;
}

// Du lieu khong doi chi gui lai khi bat keepalive (UnchangedResendSeconds > 0)
bool ResendDue(ulong lastMs)
{
   return UnchangedResendSeconds > 0 && Due(lastMs, UnchangedResendSeconds);
}

int EnsureTickSlot(string sym)
{
   for(int i=0; i<ArraySize(g_bufSym); i++)
      if(g_bufSym[i] == sym) return i;

   int n = ArraySize(g_bufSym);
   ArrayResize(g_bufSym, n+1);
   ArrayResize(g_bufBid, n+1);
   ArrayResize(g_bufAsk, n+1);
   ArrayResize(g_bufLast, n+1);
   ArrayResize(g_bufTimeMsc, n+1);
   ArrayResize(g_bufDigits, n+1);
   ArrayResize(g_bufDirty, n+1);
   ArrayResize(g_bufLastSentMs, n+1);

   g_bufSym[n] = sym;
   g_bufBid[n] = 0.0;
   g_bufAsk[n] = 0.0;
   g_bufLast[n] = 0.0;
   g_bufTimeMsc[n] = 0;
   g_bufDigits[n] = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   g_bufDirty[n] = false;
   g_bufLastSentMs[n] = 0;
   return n;
}

bool IsFastTickTarget(string sym)
{
   string cleanSym = TrimUpper(sym);
   if(cleanSym == "") return false;
   if(cleanSym == TrimUpper(_Symbol)) return true;

   string trimmedCsv = FastTickSymbols;
   StringTrimLeft(trimmedCsv);
   StringTrimRight(trimmedCsv);

   // Khi FastTickSymbols de trong -> moi cap dang hien thi tren Market Watch deu la target
   if(trimmedCsv == "")
      return IsSymbolVisibleInMarketWatch(cleanSym);

   string list[];
   int n = StringSplit(trimmedCsv, ',', list);
   for(int i=0; i<n; i++)
   {
      if(TrimUpper(list[i]) == cleanSym) return true;
   }
   return false;
}

// Fast, zero-network buffer update inside OnTick()
void BufferTick(string sym)
{
   if(!EnableFastTickPush || sym == "" || !IsFastTickTarget(sym)) return;

   MqlTick tick;
   if(!SymbolInfoTick(sym, tick)) return;
   if(tick.bid <= 0.0 || tick.ask <= 0.0) return;

   int idx = EnsureTickSlot(sym);
   // Gia khong doi -> khong gui lai (tru khi bat keepalive)
   if(tick.bid == g_bufBid[idx] && tick.ask == g_bufAsk[idx] &&
      !ResendDue(g_bufLastSentMs[idx])) return;

   g_bufBid[idx] = tick.bid;
   g_bufAsk[idx] = tick.ask;
   g_bufLast[idx] = tick.last;
   g_bufTimeMsc[idx] = tick.time_msc;
   g_bufDirty[idx] = true;
}

void BufferAllTicks()
{
   string targets[];
   int n = CollectSymbolsFromCsvOrMarketWatch(FastTickSymbols, targets, true);
   for(int i=0; i<n; i++)
   {
      string s = targets[i];
      if(!IsSymbolVisibleInMarketWatch(s)) continue;
      BufferTick(s);
   }
}

// Gom cac tick dang cho gui. Tra ve chuoi JSON items ("" neu khong co) va danh sach chi so.
string CollectDirtyTicksJson(int &chosenIndices[])
{
   ArrayResize(chosenIndices, 0);
   if(!EnableFastTickPush) return "";

   ulong nowMs = GetTickCount64();
   int flushCadence = MathMax(50, TickFlushIntervalMs);
   if(nowMs - g_lastTickFlushMs < (ulong)flushCadence) return "";

   int minGap = MathMax(50, FastTickMinMs);
   string itemsJson = "";

   for(int i=0; i<ArraySize(g_bufSym); i++)
   {
      if(!g_bufDirty[i]) continue;
      if(!IsSymbolVisibleInMarketWatch(g_bufSym[i])) continue;
      if(nowMs - g_bufLastSentMs[i] < (ulong)minGap) continue;

      if(itemsJson != "") itemsJson += ",";
      itemsJson += StringFormat(
         "{\"symbol\":\"%s\",\"bid\":%.*f,\"ask\":%.*f,\"last\":%.*f,\"time_msc\":%I64u,\"timestamp\":%d,\"consumer_id\":\"%s\"}",
         JsonEscape(g_bufSym[i]),
         g_bufDigits[i], g_bufBid[i],
         g_bufDigits[i], g_bufAsk[i],
         g_bufDigits[i], g_bufLast[i],
         g_bufTimeMsc[i],
         (int)TimeCurrent(),
         JsonEscape(ConsumerId)
      );

      int k = ArraySize(chosenIndices);
      ArrayResize(chosenIndices, k+1);
      chosenIndices[k] = i;
   }
   return itemsJson;
}

void MarkTicksSent(int &chosenIndices[])
{
   ulong nowMs = GetTickCount64();
   g_lastTickFlushMs = nowMs;
   g_tickBatchCount += (ulong)ArraySize(chosenIndices);
   for(int j=0; j<ArraySize(chosenIndices); j++)
   {
      int idx = chosenIndices[j];
      g_bufDirty[idx] = false;
      g_bufLastSentMs[idx] = nowMs;
   }
}

// Tick rieng le: chi dung khi chu ky nay khong co request nen nao de gui kem
void FlushBufferedTicks()
{
   if(!EnableFastTickPush || g_netBusy) return;

   ResetDailyCountersIfNeeded();

   int chosenIndices[];
   string itemsJson = CollectDirtyTicksJson(chosenIndices);
   if(itemsJson == "") return;

   string body = "{\"ticks\":[" + itemsJson + "]}";
   string resp;
   int status = 0;
   if(HttpRequest("POST", "/api/mt5/ticks/batch", body, resp, status, 900, false))
   {
      MarkTicksSent(chosenIndices);
      RenderConnectionComment();
   }
}

string GetAccountModeText()
{
   ENUM_ACCOUNT_TRADE_MODE mode = (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE);
   if(mode == ACCOUNT_TRADE_MODE_REAL) return "REAL";
   if(mode == ACCOUNT_TRADE_MODE_CONTEST) return "CONTEST";
   return "DEMO";
}

void PublishAccountInfo(bool force=false)
{
   if(!EnableAccountSync || g_netBusy) return;

   long   login         = (long)AccountInfoInteger(ACCOUNT_LOGIN);
   long   leverage      = (long)AccountInfoInteger(ACCOUNT_LEVERAGE);
   bool   tradeAllowed  = (bool)AccountInfoInteger(ACCOUNT_TRADE_ALLOWED);
   bool   expertAllowed = (bool)AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
   string name          = AccountInfoString(ACCOUNT_NAME);
   string server        = AccountInfoString(ACCOUNT_SERVER);
   string company       = AccountInfoString(ACCOUNT_COMPANY);
   string currency      = AccountInfoString(ACCOUNT_CURRENCY);
   string modeText      = GetAccountModeText();

   double balance       = AccountInfoDouble(ACCOUNT_BALANCE);
   double equity        = AccountInfoDouble(ACCOUNT_EQUITY);
   double margin        = AccountInfoDouble(ACCOUNT_MARGIN);
   double freeMargin    = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double marginLevel   = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   double profit        = AccountInfoDouble(ACCOUNT_PROFIT);
   int    posCount      = PositionsTotal();
   int    ordersCount   = OrdersTotal();

   string stateSig = StringFormat("%I64d|%.2f|%.2f|%.2f|%.2f|%.2f|%d|%d|%s",
                                  login, balance, equity, margin, freeMargin, profit,
                                  posCount, ordersCount, modeText);
   if(!force && stateSig == g_lastAccountState && !ResendDue(g_lastAccountSent)) return;

   string body = StringFormat(
      "{\"account_id\":\"%I64d\",\"login\":%I64d,\"name\":\"%s\",\"server\":\"%s\","
      "\"broker\":\"%s\",\"currency\":\"%s\",\"leverage\":%I64d,\"account_mode\":\"%s\","
      "\"trade_allowed\":%s,\"expert_allowed\":%s,"
      "\"balance\":%.2f,\"equity\":%.2f,\"margin\":%.2f,\"free_margin\":%.2f,"
      "\"margin_level\":%.2f,\"profit\":%.2f,\"positions_count\":%d,\"orders_count\":%d,"
      "\"timestamp\":%d}",
      login, login, JsonEscape(name), JsonEscape(server),
      JsonEscape(company), JsonEscape(currency), leverage, JsonEscape(modeText),
      tradeAllowed ? "true" : "false", expertAllowed ? "true" : "false",
      balance, equity, margin, freeMargin,
      marginLevel, profit, posCount, ordersCount,
      (int)TimeCurrent()
   );

   string response;
   int status = 0;
   if(HttpRequest("POST", "/api/mt5/account-info", body, response, status))
   {
      g_lastAccountState = stateSig;
      g_lastAccountSent = GetTickCount64();
   }
   else
   {
      string errSig = "ERR|" + IntegerToString(status) + "|" + response;
      if(errSig != g_lastAccountState)
      {
         g_lastAccountState = errSig;
         Print("[ACCOUNT] Sync failed. HTTP=", status, " response=", response);
      }
   }
}

double ReadCommissionPerLotFromHistory(string symbol, bool &hasHistory)
{
   hasHistory=false;
   datetime toTime=TimeCurrent();
   datetime fromTime=toTime-(datetime)(30*86400);
   if(!HistorySelect(fromTime,toTime)) return 0.0;

   double totalCommission=0.0;
   double openedVolume=0.0;
   int matchedDeals=0;

   for(int i=HistoryDealsTotal()-1;i>=0;i--)
   {
      ulong ticket=HistoryDealGetTicket(i);
      if(ticket==0 || HistoryDealGetString(ticket,DEAL_SYMBOL)!=symbol) continue;

      long entry=HistoryDealGetInteger(ticket,DEAL_ENTRY);
      if(entry!=DEAL_ENTRY_IN && entry!=DEAL_ENTRY_OUT && entry!=DEAL_ENTRY_INOUT) continue;

      matchedDeals++;
      totalCommission+=MathAbs(HistoryDealGetDouble(ticket,DEAL_COMMISSION));
      if(entry==DEAL_ENTRY_IN || entry==DEAL_ENTRY_INOUT)
         openedVolume+=HistoryDealGetDouble(ticket,DEAL_VOLUME);
   }

   if(matchedDeals<=0 || openedVolume<=0) return 0.0;
   hasHistory=true;
   return totalCommission/openedVolume;
}

void PublishCommissionSnapshot()
{
   if(!EnableCommissionSync || g_netBusy) return;

   string symbols[];
   string accountId = IntegerToString((long)AccountInfoInteger(ACCOUNT_LOGIN));

   int count = CollectSymbolsFromCsvOrMarketWatch(CommissionSymbols, symbols, true);
   if(count <= 0) return;

   string items = "[";
   string stateSig = "acc=" + accountId + "|";
   int sent = 0;

   for(int i = 0; i < count; i++)
   {
      string symbol = symbols[i];
      if(symbol == "" || !IsSymbolVisibleInMarketWatch(symbol)) continue;

      bool hasHistory = false;
      double commission = ReadCommissionPerLotFromHistory(symbol, hasHistory);
      if(!hasHistory) continue;

      double point        = SymbolInfoDouble(symbol, SYMBOL_POINT);
      double tickValue    = SymbolInfoDouble(symbol, SYMBOL_TRADE_TICK_VALUE);
      double contractSize = SymbolInfoDouble(symbol, SYMBOL_TRADE_CONTRACT_SIZE);
      if(point <= 0) continue;

      double swapLong  = SymbolInfoDouble(symbol, SYMBOL_SWAP_LONG);
      double swapShort = SymbolInfoDouble(symbol, SYMBOL_SWAP_SHORT);

      if(sent > 0) items += ",";
      items += "{\"symbol\":\"" + JsonEscape(symbol) + "\""
             + ",\"commission_per_lot\":" + DoubleToString(commission, 6)
             + ",\"swap_long\":" + DoubleToString(swapLong, 8)
             + ",\"swap_short\":" + DoubleToString(swapShort, 8)
             + ",\"contract_size\":" + DoubleToString(contractSize, 2)
             + ",\"tick_value\":" + DoubleToString(tickValue, 8)
             + ",\"point_size\":" + DoubleToString(point, 10)
             + ",\"source_updated_at\":" + IntegerToString((int)TimeCurrent()) + "}";

      stateSig += symbol + ":" + DoubleToString(commission, 6) + ":" +
                  DoubleToString(swapLong, 6) + ":" + DoubleToString(swapShort, 6) + ";";
      sent++;
   }

   items += "]";
   if(sent <= 0) return;

   if(("OK|" + stateSig) == g_lastCommissionState && !ResendDue(g_lastCommissionSent)) return;   // khong doi -> khong gui

   string body = "{\"account_id\":\"" + accountId + "\",\"items\":" + items + "}";
   string response;
   int status = 0;

   if(HttpRequest("POST", "/api/mt5/commissions", body, response, status))
   {
      g_lastCommissionSent = GetTickCount64();
      string okState = "OK|" + stateSig;
      if(okState != g_lastCommissionState)
      {
         g_lastCommissionState = okState;
         Print("[COMMISSION] History snapshot synced: ", sent, " symbols for account ", accountId);
      }
   }
   else
   {
      string errState = "ERR|" + IntegerToString(status) + "|" + response;
      if(errState != g_lastCommissionState)
      {
         g_lastCommissionState = errState;
         Print("[COMMISSION] Sync failed. HTTP=", status, " response=", response);
      }
   }
}

// Xoa bo nho "da gui" de lan gui ke tiep day lai toan bo du lieu len server
string g_resyncToken = "";
void ForceResync()
{
   g_lastScanPayload = "";
   g_lastMwPayload = "";
   g_lastTodaySignalsPayload = "";
   g_lastTodayStaticSig = "";
   g_lastCommissionState = "";
   g_lastCommissionPost = 0;
   g_lastHistoryDigest = "";
   g_lastAccountState = "";
   for(int i=0; i<ArraySize(g_candleKeys); i++)
   {
      g_candleFullMs[i] = 0;
      g_candleRetryMs[i] = 0;
      g_candleGapFrom[i] = 0;
      g_candleDigests[i] = "";
      g_candleFullDigests[i] = "";
   }
   for(int i=0; i<ArraySize(g_bufSym); i++)
   {
      g_bufDirty[i] = true;
      g_bufLastSentMs[i] = 0;
   }
   Print("[SERVER] Gui lai toan bo du lieu theo yeu cau cua server/web.");
}

void SendHeartbeat()
{
   if(g_netBusy) return;
   string response; int status;
   // Heartbeat chi bao trang thai ket noi; khong gui so du/equity dinh ky.
   string details = "consumer=" + JsonEscape(ConsumerId) + "; account-sync=on-demand";
   string body = "{\"component\":\"MT5-Connector\",\"status\":\"online\",\"details\":\"" + JsonEscape(details) + "\"}";
   if(HttpRequest("POST","/api/heartbeat",body,response,status))
   {
      g_lastHeartbeat=GetTickCount64();
      // Heartbeat san co san chuyen yeu cau tu web; chi luc nay moi gui account-info.
      if(JsonValue(response,"account_refresh_requested")=="true")
         PublishAccountInfo(true);
      // Token doi = web bam nut hoac server vua khoi dong lai
      string token = JsonValue(response,"resync_token");
      if(token != "" && g_resyncToken != "" && token != g_resyncToken)
      {
         ForceResync();
         PublishAccountInfo(true);
      }
      if(token != "") g_resyncToken = token;
   }
   else
      Print("[SERVER] Heartbeat failed. HTTP=",status," response=",response);

   // Chuyen tiep heartbeat cua indicator (indicator khong goi duoc WebRequest)
   if(GlobalVariableCheck("HB_RSI_Indicator") &&
      (long)NowGmt7()-(long)GlobalVariableGet("HB_RSI_Indicator")<=30)
      HttpRequest("POST","/api/heartbeat",
         "{\"component\":\"rsi-divergence-indicator\",\"status\":\"online\",\"details\":\"via ServerConnector\"}",
         response,status);
}

void ImportLegacyDivergenceSignal()
{
   if(!EnableLegacyDivergenceImport || g_netBusy) return;
   string prefix="DIVSIGNAL_";
   if(!GlobalVariableCheck(prefix+"ACTIVE") || GlobalVariableGet(prefix+"ACTIVE")<0.5) return;
   if(!GlobalVariableCheck(prefix+"TIME") || !GlobalVariableCheck(prefix+"TYPE") ||
      !GlobalVariableCheck(prefix+"ENTRY") || !GlobalVariableCheck(prefix+"SL")) return;

   int file=FileOpen("DIVSIGNAL_SYMBOL.txt",FILE_READ|FILE_TXT|FILE_COMMON);
   if(file==INVALID_HANDLE) return;
   string line=FileReadString(file);
   FileClose(file);
   string parts[];
   int count=StringSplit(line,'|',parts);
   if(count<2) return;

   string symbol=parts[0];
   string timeframe=parts[1];
   int type=(int)GlobalVariableGet(prefix+"TYPE");
   double entry=GlobalVariableGet(prefix+"ENTRY");
   double sl=GlobalVariableGet(prefix+"SL");
   datetime signalTime=(datetime)GlobalVariableGet(prefix+"TIME");
   double score=0;
   if(GlobalVariableCheck(prefix+"SCORE")) score=GlobalVariableGet(prefix+"SCORE");

   string signature=IntegerToString((int)signalTime)+"|"+symbol+"|"+timeframe+"|"+IntegerToString(type);
   if(signature==g_lastLegacySignature) return;
   if(symbol=="" || entry<=0 || sl<=0 || signalTime<=0) return;
   if(NowGmt7()-signalTime>MaxLegacySignalAgeSeconds) return;

   string direction=(type>0)?"BUY":"SELL";
   string source="div-"+symbol+"-"+timeframe+"-"+IntegerToString((int)signalTime);
   string body=StringFormat("{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"direction\":\"%s\",\"entry\":%.8f,\"sl\":%.8f,\"score\":%.2f,\"source\":\"%s\"}",
      JsonEscape(symbol),JsonEscape(timeframe),direction,entry,sl,score,JsonEscape(source));
   string response; int status;
   if(HttpRequest("POST","/api/signals",body,response,status))
   {
      g_lastLegacySignature=signature;
      Print("[SERVER] Imported legacy divergence: ",symbol," ",timeframe," ",direction,
            " signal_id=",JsonValue(response,"signal_id"));
   }
   else
      Print("[SERVER] Legacy signal import failed. HTTP=",status," response=",response);
}

void ImportDivergenceQueue()
{
   if(g_netBusy) return;
   int file=FileOpen("DIVSIGNAL_QUEUE.txt",FILE_READ|FILE_TXT|FILE_COMMON|FILE_SHARE_READ|FILE_SHARE_WRITE);
   if(file==INVALID_HANDLE) return;
   long cursor=0;
   if(GlobalVariableCheck(g_queueCursorName)) cursor=(long)GlobalVariableGet(g_queueCursorName);
   // File bi xoa/ghi lai (it dong hon con tro) thi doc lai tu dau
   long totalLines=0;
   while(!FileIsEnding(file)) { FileReadString(file); totalLines++; }
   if(totalLines<cursor) { cursor=0; GlobalVariableSet(g_queueCursorName,0); }
   FileSeek(file,0,SEEK_SET);
   long lineNo=0;
   while(!FileIsEnding(file))
   {
      string line=FileReadString(file);
      if(lineNo++<cursor) continue;
      if(line=="") { GlobalVariableSet(g_queueCursorName,(double)lineNo); continue; }
      string p[];
      if(StringSplit(line,'|',p)<8) { GlobalVariableSet(g_queueCursorName,(double)lineNo); continue; }
      string symbol=p[0], tf=p[1], direction=p[2], divType=p[3];
      datetime signalTime=(datetime)StringToInteger(p[4]);
      double entry=StringToDouble(p[5]), sl=StringToDouble(p[6]), score=StringToDouble(p[7]);
      datetime detectedAt=(ArraySize(p)>=9)?(datetime)StringToInteger(p[8]):signalTime;
      if(symbol=="" || (direction!="BUY" && direction!="SELL") || signalTime<=0 || entry<=0 || sl<=0)
      { GlobalVariableSet(g_queueCursorName,(double)lineNo); continue; }

      if(detectedAt<=0 || NowGmt7()-detectedAt>MaxLegacySignalAgeSeconds)
      {
         GlobalVariableSet(g_queueCursorName,(double)lineNo);
         Print("[SERVER] Skipped expired queued signal: ",symbol," ",tf," ",direction);
         continue;
      }

      string source=StringFormat("div-%d-%d",(int)signalTime,(int)lineNo);
      string body=StringFormat("{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"direction\":\"%s\",\"entry\":%.8f,\"sl\":%.8f,\"score\":%.2f,\"source\":\"%s\"}",
         JsonEscape(symbol),JsonEscape(tf),direction,entry,sl,score,JsonEscape(source));
      string response; int status;
      if(!HttpRequest("POST","/api/signals",body,response,status))
      {
         if(status==400 || status==422)
         {
            GlobalVariableSet(g_queueCursorName,(double)lineNo);
            Print("[SERVER] Invalid queued signal skipped. HTTP=",status," response=",response);
            continue;
         }
         Print("[SERVER] Divergence queue upload failed. HTTP=",status," response=",response);
         break;
      }
      GlobalVariableSet(g_queueCursorName,(double)lineNo);
      Print("[SERVER] Divergence uploaded: ",symbol," ",tf," ",direction," ",divType,
            " signal_id=",JsonValue(response,"signal_id"));
   }
   FileClose(file);
}

void PublishScanStatus()
{
   if(g_netBusy || !Due(g_lastScanPost,3)) return;
   g_lastScanPost=GetTickCount64();
   string raw="";
   int file=FileOpen("DIVSCAN_SYMBOLS.txt",FILE_READ|FILE_TXT|FILE_COMMON|FILE_SHARE_READ|FILE_SHARE_WRITE);
   if(file!=INVALID_HANDLE)
   {
      raw=FileReadString(file);
      FileClose(file);
   }
   string fields[];
   int fieldCount=StringSplit(raw,'#',fields);
   datetime scanTime=0;
   string symbolsJson="[]";
   if(fieldCount>=1) scanTime=(datetime)StringToInteger(fields[0]);
   if(fieldCount>=2 && scanTime>0 && NowGmt7()-scanTime<=30)
   {
      string entries[];
      int entryCount=StringSplit(fields[1],';',entries);
      string jsonItems="";
      for(int i=0;i<entryCount;i++)
      {
         string pair[];
         if(StringSplit(entries[i],'|',pair)<2) continue;
         string item=pair[0]+" "+pair[1];
         if(item==" ") continue;
         if(jsonItems!="") jsonItems+=",";
         jsonItems+="\""+JsonEscape(item)+"\"";
      }
      symbolsJson="["+jsonItems+"]";
   }
   string body="{\"component\":\"AI-OOP-V8\",\"symbols\":"+symbolsJson+"}";
   if(body == g_lastScanPayload && !ResendDue(g_lastScanSent)) return;

   string response; int status;
   if(HttpRequest("POST","/api/scans",body,response,status))
   {
      g_lastScanPayload = body;
      g_lastScanSent = GetTickCount64();
   }
   else
      Print("[SERVER] Scan status upload failed. HTTP=",status," response=",response);
}

// Gui DANH SACH MARKET WATCH that (them/bot cap tien tren MT5 la web tu them/bot theo)
void PublishMarketWatchList()
{
   if(g_netBusy || !Due(g_lastMwPost,5)) return;
   g_lastMwPost=GetTickCount64();
   string syms[];
   int n=CollectSymbolsFromCsvOrMarketWatch("",syms,false);
   string items="";
   for(int i=0;i<n;i++)
   {
      if(items!="") items+=",";
      items+="\""+JsonEscape(syms[i])+"\"";
   }
   string body="{\"component\":\"MARKET-WATCH\",\"symbols\":["+items+"]}";
   if(body==g_lastMwPayload && !ResendDue(g_lastMwSent)) return;

   string response; int status;
   if(HttpRequest("POST","/api/scans",body,response,status))
   {
      g_lastMwPayload=body;
      g_lastMwSent=GetTickCount64();
   }
   else
      Print("[SERVER] Market Watch list upload failed. HTTP=",status," response=",response);
}

void PublishTodaySignals()
{
   if(g_netBusy) return;
   string items="";
   string staticSig="";   // chu ky cac tin hieu KHONG gom current_rsi (truong doi lien tuc)
   int itemCount=0;
   int file=FileOpen("DIVTODAY_SIGNALS.txt",FILE_READ|FILE_TXT|FILE_COMMON|FILE_SHARE_READ|FILE_SHARE_WRITE);
   if(file==INVALID_HANDLE) return;
   {
      if(!FileIsEnding(file)) FileReadString(file);
      while(!FileIsEnding(file) && itemCount<200) // server nhan toi da 200
      {
         string line=FileReadString(file);
         if(line=="") continue;
         string p[];
         if(StringSplit(line,'|',p)<10) continue;
         string symbol=p[0], tf=p[1], direction=p[2], divType=p[3], sigType=p[4];
         long signalTime=StringToInteger(p[5]);
         datetime pivotTime1=0,pivotTime2=0;
         if(ArraySize(p)>=12)
         {
            pivotTime1=(datetime)StringToInteger(p[10]);
            pivotTime2=(datetime)StringToInteger(p[11]);
         }
         double score=0, strongThreshold=0, rsiDiff=0, volumeRatio=0, rejectionScore=0, currentRSI=0;
         string strength="";
         int trendBonus=0, distanceBars=0;
         if(ArraySize(p)>=21)
         {
            score=StringToDouble(p[12]);
            strength=p[13];
            strongThreshold=StringToDouble(p[14]);
            rsiDiff=StringToDouble(p[15]);
            volumeRatio=StringToDouble(p[16]);
            rejectionScore=StringToDouble(p[17]);
            trendBonus=(int)StringToInteger(p[18]);
            distanceBars=(int)StringToInteger(p[19]);
            currentRSI=StringToDouble(p[20]);
         }
         if(symbol=="" || (direction!="BUY" && direction!="SELL") || signalTime<=0) continue;
         if(sigType!="RT" && sigType!="HIST") sigType="RT";
         itemCount++;
         for(int k=0; k<MathMin(20,ArraySize(p)); k++) staticSig+=p[k]+"|";
         staticSig+=";";
         if(items!="") items+=",";
         items+=StringFormat("{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"direction\":\"%s\",\"divergence\":\"%s\",\"signal_type\":\"%s\",\"signal_time\":%d,\"price1\":%.8f,\"price2\":%.8f,\"rsi1\":%.2f,\"rsi2\":%.2f,\"time1\":%d,\"time2\":%d,\"score\":%.2f,\"strength\":\"%s\",\"strong_threshold\":%.2f,\"rsi_diff\":%.3f,\"volume_ratio\":%.3f,\"rejection_score\":%.3f,\"trend_bonus\":%d,\"distance_bars\":%d,\"current_rsi\":%.2f}",
            JsonEscape(symbol),JsonEscape(tf),direction,JsonEscape(divType),sigType,(int)signalTime,
            StringToDouble(p[6]),StringToDouble(p[7]),StringToDouble(p[8]),StringToDouble(p[9]),
            (int)pivotTime1,(int)pivotTime2,score,JsonEscape(strength),strongThreshold,rsiDiff,volumeRatio,rejectionScore,trendBonus,distanceBars,currentRSI);
      }
      FileClose(file);
   }
   int brokerOffset=(int)MathRound((double)(TimeTradeServer()-TimeGMT())/900.0)*900;
   string body="{\"broker_offset_sec\":"+IntegerToString(brokerOffset)+",\"signals\":["+items+"]}";
   if(body == g_lastTodaySignalsPayload && !ResendDue(g_lastTodaySent)) return;
   // Tin hieu khong doi, chi current_rsi nhich theo gia: gui lai thua (toi da 200 tin hieu / lan) -> gioi han tan suat.
   if(staticSig == g_lastTodayStaticSig && TodaySignalsLiveSeconds > 0 && !Due(g_lastTodaySent, TodaySignalsLiveSeconds)) return;

   string response; int status;
   if(HttpRequest("POST","/api/today-signals",body,response,status))
   {
      g_lastTodaySignalsPayload = body;
      g_lastTodayStaticSig = staticSig;
      g_lastTodaySent = GetTickCount64();
   }
   else
      Print("[SERVER] Today signals upload failed. HTTP=",status," response=",response);
}

ENUM_TIMEFRAMES ChartTimeframeFromText(string tf)
{
   if(tf=="M1") return PERIOD_M1;
   if(tf=="M5") return PERIOD_M5;
   if(tf=="M15") return PERIOD_M15;
   if(tf=="M30") return PERIOD_M30;
   if(tf=="H1") return PERIOD_H1;
   if(tf=="H4") return PERIOD_H4;
   if(tf=="D1") return PERIOD_D1;
   return PERIOD_CURRENT;
}

int BuildChartTargets(string &symbols[], string &timeframes[])
{
   ArrayResize(symbols, 0);
   ArrayResize(timeframes, 0);

   string raw="";
   int file=FileOpen("DIVSCAN_SYMBOLS.txt",FILE_READ|FILE_TXT|FILE_COMMON|FILE_SHARE_READ|FILE_SHARE_WRITE);
   if(file!=INVALID_HANDLE)
   {
      raw=FileReadString(file);
      FileClose(file);
   }

   string fields[];
   if(StringSplit(raw,'#',fields)>=2)
   {
      datetime scanTime=(datetime)StringToInteger(fields[0]);
      if(scanTime>0 && NowGmt7()-scanTime<=60)
      {
         string entries[];
         int count=StringSplit(fields[1],';',entries);
         for(int i=0;i<count;i++)
         {
            string pair[];
            if(StringSplit(entries[i],'|',pair)<2) continue;
            string s=TrimUpper(pair[0]), t=TrimUpper(pair[1]);
            if(s=="" || t=="") continue;
            if(ChartTimeframeFromText(t)==PERIOD_CURRENT) continue;
            bool dup=false;
            for(int k=0;k<ArraySize(symbols);k++)
               if(symbols[k]==s && timeframes[k]==t) { dup=true; break; }
            if(dup) continue;
            int n=ArraySize(symbols);
            ArrayResize(symbols,n+1); ArrayResize(timeframes,n+1);
            symbols[n]=s; timeframes[n]=t;
         }
      }
   }

   if(ArraySize(symbols)==0)
   {
      string symList[];
      string tfList[];
      int sc=CollectSymbolsFromCsvOrMarketWatch(FallbackSymbols, symList, true);
      int tc=StringSplit(FallbackTimeframes,',',tfList);
      if(sc>0 && tc>0)
      {
         for(int i=0;i<sc;i++)
         {
            string s=symList[i];
            if(s=="") continue;
            for(int j=0;j<tc;j++)
            {
               string t=TrimUpper(tfList[j]);
               if(ChartTimeframeFromText(t)==PERIOD_CURRENT) continue;
               bool dup=false;
               for(int k=0;k<ArraySize(symbols);k++)
                  if(symbols[k]==s && timeframes[k]==t) { dup=true; break; }
               if(dup) continue;
               int n=ArraySize(symbols);
               ArrayResize(symbols,n+1); ArrayResize(timeframes,n+1);
               symbols[n]=s; timeframes[n]=t;
            }
         }
      }
   }
   // Always publish one D1 stream for every symbol selected above.
   // DIVSCAN_SYMBOLS.txt may contain only M15/H1, so relying on its
   // timeframe list alone leaves the frontend D1 panel without candles.
   int baseCount = ArraySize(symbols);
   for(int i=0; i<baseCount; i++)
   {
      string s = symbols[i];
      if(s=="") continue;

      bool hasD1 = false;
      for(int k=0; k<ArraySize(symbols); k++)
      {
         if(symbols[k]==s && timeframes[k]=="D1")
         {
            hasD1 = true;
            break;
         }
      }
      if(hasD1) continue;

      int n = ArraySize(symbols);
      ArrayResize(symbols, n+1);
      ArrayResize(timeframes, n+1);
      symbols[n] = s;
      timeframes[n] = "D1";
   }

   return ArraySize(symbols);
}

double GetRealSymbolAsk(string symbol)
{
   MqlTick tick;
   if(SymbolInfoTick(symbol, tick) && tick.ask > 0.0 && MathIsValidNumber(tick.ask))
      return tick.ask;
   double ask = SymbolInfoDouble(symbol, SYMBOL_ASK);
   if(ask > 0.0 && MathIsValidNumber(ask))
      return ask;
   return 0.0;
}

int FindCandleCacheIndex(string key)
{
   for(int i=0; i<ArraySize(g_candleKeys); i++)
      if(g_candleKeys[i] == key) return i;
   int n = ArraySize(g_candleKeys);
   ArrayResize(g_candleKeys, n+1);
   ArrayResize(g_candleDigests, n+1);
   ArrayResize(g_candleLastCurrentTime, n+1);
   g_candleLastCurrentTime[n] = 0;
   ArrayResize(g_candleLastClosedTime, n+1);
   g_candleLastClosedTime[n] = 0;
   ArrayResize(g_candleFullMs, n+1);
   g_candleFullMs[n] = 0;
   ArrayResize(g_candleRetryMs, n+1);
   g_candleRetryMs[n] = 0;
   ArrayResize(g_candleFastMs, n+1);
   g_candleFastMs[n] = 0;
   ArrayResize(g_candleGapFrom, n+1);
   g_candleGapFrom[n] = 0;
   ArrayResize(g_candleFullDigests, n+1);
   g_candleFullDigests[n] = "";
   g_candleKeys[n] = key;
   g_candleDigests[n] = "";
   return n;
}

bool PublishCandleBatch(string symbol, string tfText, ENUM_TIMEFRAMES period, bool forceFull, bool initialFull)
{
   g_candleReqState = 0;
   if(g_netBusy || symbol=="" || period==PERIOD_CURRENT) return false;
   if(!IsSymbolVisibleInMarketWatch(symbol)) return false;

   ResetDailyCountersIfNeeded();

   if(!SeriesInfoInteger(symbol, period, SERIES_SYNCHRONIZED))
   {
      MqlRates warmup[];
      CopyRates(symbol, period, 0, 10, warmup);
      return false;
   }

   string cacheKey = symbol + "|" + tfText;
   int cacheIdx = FindCandleCacheIndex(cacheKey);

   // D1 va H1 deu la khung phu: gioi han tan suat cap nhat de giam tai.
   if(!forceFull && period == PERIOD_D1 && D1FastSeconds > 0 && !Due(g_candleFastMs[cacheIdx], D1FastSeconds))
      return true;
   if(!forceFull && period == PERIOD_H1 && H1FastSeconds > 0 && !Due(g_candleFastMs[cacheIdx], H1FastSeconds))
      return true;
   // M15: nen dang chay doi gia/volume lien tuc nen digest luon khac -> truoc day request nao cung gui.
   // Gio gioi han tan suat; co nen moi (hoac dang sua hong nen) thi bo qua gioi han de khong tre nen dong.
   if(!forceFull && period == PERIOD_M15 && M15FastSeconds > 0 && g_candleGapFrom[cacheIdx] == 0)
   {
      datetime liveBar = iTime(symbol, period, 0);
      bool newBar = (g_candleLastCurrentTime[cacheIdx] > 0 && liveBar != g_candleLastCurrentTime[cacheIdx]);
      if(!newBar && !Due(g_candleFastMs[cacheIdx], M15FastSeconds))
         return true;
   }

   int want;
   bool gapRepair = (g_candleGapFrom[cacheIdx] > 0 && !initialFull);
   int startPos = 0;
   if(period == PERIOD_D1 || period == PERIOD_H1)
   {
      // H1 dung cung so nen voi D1; chi gui it nen moi khi khoi dong.
      // Cac lan cap nhat tiep theo chi gui mot so nen gan nhat.
      want = forceFull
         ? MathMax(2, MathMin(100, initialFull ? D1ChartBarsToSend : 5))
         : MathMax(2, MathMin(20, D1FastCandleBars));
   }
   else
   {
      // M15 fast path sends one candle only. Closed-bar confirmation is handled
      // separately below; full snapshots still retain the requested chart history.
      want = forceFull
         ? (initialFull
            ? MathMax(50, MathMin(1000, ChartBarsToSend))
            : 150)
         : MathMax(1, MathMin(200, FastCandleBars));
   }

   if(gapRepair)
   {
      int shift = iBarShift(symbol, period, (datetime)g_candleGapFrom[cacheIdx], false);
      if(shift > 1)
      {
         startPos = shift - 1;
         want = MathMin(1000, shift);
      }
      else
      {
         g_candleGapFrom[cacheIdx] = 0;
         gapRepair = false;
      }
   }

   // M15: when a new bar appears, first publish the just-closed bar once.
   // The next rotation publishes the new live bar; each fast request carries 1 bar.
   if(!forceFull && !gapRepair && period == PERIOD_M15)
   {
      datetime currentBarTime = iTime(symbol, period, 0);
      datetime closedBarTime = iTime(symbol, period, 1);
      if(currentBarTime > 0 && closedBarTime > 0 &&
         g_candleLastCurrentTime[cacheIdx] > 0 &&
         currentBarTime != g_candleLastCurrentTime[cacheIdx] &&
         closedBarTime != g_candleLastClosedTime[cacheIdx])
      {
         startPos = 1;
         want = 1;
      }
      else
      {
         startPos = 0;
         want = 1;
      }
   }

   MqlRates rates[];
   ArraySetAsSeries(rates,false);
   int copied = CopyRates(symbol, period, startPos, want, rates);
   if(copied < 1) return false;

   int priceDigits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   if(priceDigits<0) priceDigits=0;
   if(priceDigits>10) priceDigits=10;
   string candles="[";
   int validCount=0;

   for(int i=0;i<copied;i++)
   {
      double o=rates[i].open, h=rates[i].high, l=rates[i].low, c=rates[i].close;
      if(rates[i].time<=0 || o<=0 || h<=0 || l<=0 || c<=0) continue;
      if(h<MathMax(o,MathMax(c,l)) || l>MathMin(o,MathMin(c,h))) continue;
      if(validCount>0) candles+=",";
      long vol = (long)MathMax((long)0,rates[i].tick_volume);
      candles+="{\"time\":"+IntegerToString((int)rates[i].time)+
               ",\"open\":"+DoubleToString(o,priceDigits)+
               ",\"high\":"+DoubleToString(h,priceDigits)+
               ",\"low\":"+DoubleToString(l,priceDigits)+
               ",\"close\":"+DoubleToString(c,priceDigits)+
               ",\"volume\":"+IntegerToString(vol)+"}";
      validCount++;
   }
   candles+="]";
   if(validCount<1) return false;

   MqlRates lastBar = rates[copied-1];
   string digest = StringFormat("%d|%d|%.10f|%.10f|%.10f|%.10f|%I64d",
                                validCount, (int)lastBar.time, lastBar.open, lastBar.high,
                                lastBar.low, lastBar.close, (long)lastBar.tick_volume);

   if(!forceFull && !gapRepair && digest == g_candleDigests[cacheIdx])
      return true;
   // Full resync dinh ky: neu thi truong dung (nen cuoi khong doi tu lan full truoc) thi bo qua
   if(forceFull && g_candleFullDigests[cacheIdx] == digest && !ResendDue(g_candleFullMs[cacheIdx]))
      return true;

   int digits=(int)SymbolInfoInteger(symbol,SYMBOL_DIGITS);
   double tickSize=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_SIZE);
   double tickValue=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_VALUE_LOSS);
   if(tickValue<=0) tickValue=SymbolInfoDouble(symbol,SYMBOL_TRADE_TICK_VALUE);
   if(tickSize<=0) tickSize=SymbolInfoDouble(symbol,SYMBOL_POINT);
   double volumeMin=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MIN);
   double volumeMax=SymbolInfoDouble(symbol,SYMBOL_VOLUME_MAX);
   double volumeStep=SymbolInfoDouble(symbol,SYMBOL_VOLUME_STEP);
   double askPrice=GetRealSymbolAsk(symbol);

   string askJson="";
   if(askPrice>0.0)
      askJson=StringFormat(",\"ask\":%.*f",digits,askPrice);

   // Gui kem tick dang cho trong cung request (tiet kiem 1 request + header HTTP)
   int tickIdx[];
   string tickItems = CollectDirtyTicksJson(tickIdx);
   string tickPart = (tickItems != "") ? (",\"ticks\":[" + tickItems + "]") : "";

   string body=StringFormat("{\"symbol\":\"%s\",\"timeframe\":\"%s\",\"digits\":%d,\"tick_size\":%.10f,\"tick_value\":%.10f,\"volume_min\":%.8f,\"volume_max\":%.8f,\"volume_step\":%.8f%s,\"candles\":%s%s}",
      JsonEscape(symbol),JsonEscape(tfText),digits,tickSize,tickValue,volumeMin,volumeMax,volumeStep,askJson,candles,tickPart);

   string response; int status;
   bool posted=HttpRequest("POST","/api/mt5/candles",body,response,status,2200);
   g_candleReqState = posted ? 1 : 2;
   if(!posted)
   {
      Print("[CHART FEED] Upload failed for ",symbol," ",tfText,". HTTP=",status," response=",response);
      // Chi lan gui FULL that bai moi phai gui full lai. Lan gui nhanh (1 nen) that bai thi KHONG gui lai 500 nen:
      // server tra previous_latest_time o lan thanh cong ke tiep, EA tu dong sua hong nen (gapRepair) chi voi cac nen thieu.
      if(forceFull)
      {
         g_candleFullMs[cacheIdx] = 0;
         g_candleFullDigests[cacheIdx] = "";
      }
      return false;
   }

   if(tickItems != "") MarkTicksSent(tickIdx);
   g_candleDigests[cacheIdx] = digest;
   if(period == PERIOD_M15 && !gapRepair)
   {
      if(forceFull)
      {
         g_candleLastCurrentTime[cacheIdx] = iTime(symbol, period, 0);
         g_candleLastClosedTime[cacheIdx] = iTime(symbol, period, 1);
      }
      else if(startPos == 1)
         g_candleLastClosedTime[cacheIdx] = (datetime)rates[copied-1].time;
      else
         g_candleLastCurrentTime[cacheIdx] = (datetime)rates[copied-1].time;
   }
   if(gapRepair)
   {
      int remainingShift = iBarShift(symbol, period, (datetime)g_candleGapFrom[cacheIdx], false);
      if(remainingShift > copied)
         g_candleGapFrom[cacheIdx] = (long)rates[copied-1].time;
      else
         g_candleGapFrom[cacheIdx] = 0;
   }
   else if(!forceFull)
   {
      int marker = StringFind(response, "previous_latest_time");
      if(marker >= 0)
      {
         int colon = StringFind(response, ":", marker);
         long serverLatest = (colon >= 0 ? (long)StringToInteger(StringSubstr(response, colon+1)) : 0);
         if(serverLatest > 0)
         {
            int serverShift = iBarShift(symbol, period, (datetime)serverLatest, false);
            if(serverShift > FastCandleBars)
               g_candleGapFrom[cacheIdx] = serverLatest;
         }
         else
         {
            // Server khong con lich su: kich hoat lai full snapshot mot lan.
            g_candleFullMs[cacheIdx] = 0;
         }
      }
   }
   g_candleBatchCount++;
   if(!forceFull) g_candleFastMs[cacheIdx] = GetTickCount64();
   else g_candleFullDigests[cacheIdx] = digest;

   // A partial full snapshot is useful, but must not be marked complete.
   // Retry the missing history after a short cooldown.
   if(forceFull && copied < want)
   {
      Print("[CHART FEED] Partial history ",symbol," ",tfText,
            ": copied ",copied,"/",want," bars; will retry.");
      return false;
   }
   return true;
}

// Moi lan chi gui vai cap symbol/timeframe de khong chan EA va khong don tai len server
void PublishChartCandles()
{
   if(g_netBusy) return;
   string symbols[];
   string timeframes[];
   int total = BuildChartTargets(symbols, timeframes);
   if(total<=0) return;

   // Chi tinh vao han muc ChartItemsPerSecond nhung cap THUC SU gui request.
   // Cap khong doi du lieu / dang bi gioi han tan suat duoc bo qua mien phi, khong chiem luot.
   int batch = MathMax(1, ChartItemsPerSecond);
   int sentCount = 0;
   for(int n=0; n<total && sentCount<batch; n++)
   {
      int i = g_chartCursor % total;
      g_chartCursor = (i + 1) % total;
      int cacheIdx = FindCandleCacheIndex(symbols[i] + "|" + timeframes[i]);
      bool initialFull = (g_candleFullMs[cacheIdx] == 0);
      bool forceFull = initialFull || (FullCandleSyncSeconds > 0 && Due(g_candleFullMs[cacheIdx], FullCandleSyncSeconds));
      if(forceFull && !Due(g_candleRetryMs[cacheIdx], 15))
         forceFull = false;

      bool published = PublishCandleBatch(symbols[i], timeframes[i], ChartTimeframeFromText(timeframes[i]), forceFull, initialFull);
      // Chi tinh luot khi THAT SU goi request (thanh cong hoac that bai). Bo qua / chua dong bo / khong du du lieu -> khong tinh.
      bool didRequest = (g_candleReqState != 0);
      if(didRequest) sentCount++;
      if(forceFull)
      {
         if(published)
            g_candleFullMs[cacheIdx] = GetTickCount64();
         else
            g_candleRetryMs[cacheIdx] = GetTickCount64();
      }

      // Cap nhat buffer tick giua cac request nen (tick duoc gui kem o request ke tiep)
      if(didRequest) BufferAllTicks();
   }
}

void PublishRealHistory()
{
   if(!EnableRealHistorySync || g_netBusy) return;
   datetime now=TimeCurrent();
   datetime fromTime=now-(datetime)(MathMax(1,HistoryLookbackDays)*86400);
   if(!HistorySelect(fromTime,now)) return;

   int totalDeals=HistoryDealsTotal();
   if(totalDeals<=0) return;

   string tradesJson="";
   int count=0;
   for(int i=totalDeals-1; i>=0 && count<200; i--)
   {
      ulong dealTicket=HistoryDealGetTicket(i);
      if(dealTicket==0) continue;
      long entryType=HistoryDealGetInteger(dealTicket,DEAL_ENTRY);
      if(entryType!=DEAL_ENTRY_OUT && entryType!=DEAL_ENTRY_INOUT) continue;

      string sym=HistoryDealGetString(dealTicket,DEAL_SYMBOL);
      if(sym=="") continue;
      long dealType=HistoryDealGetInteger(dealTicket,DEAL_TYPE);
      string dir=(dealType==DEAL_TYPE_BUY)?"SELL":"BUY";
      double vol=HistoryDealGetDouble(dealTicket,DEAL_VOLUME);
      double price=HistoryDealGetDouble(dealTicket,DEAL_PRICE);
      double profit=HistoryDealGetDouble(dealTicket,DEAL_PROFIT)
                  +HistoryDealGetDouble(dealTicket,DEAL_SWAP)
                  +HistoryDealGetDouble(dealTicket,DEAL_COMMISSION);
      long closedAt=HistoryDealGetInteger(dealTicket,DEAL_TIME);
      if(vol<=0 || closedAt<=0) continue;

      if(tradesJson!="") tradesJson+=",";
      tradesJson+=StringFormat(
         "{\"id\":\"mt5-%I64u\",\"ticket\":\"%I64u\",\"symbol\":\"%s\",\"timeframe\":\"MT5\",\"direction\":\"%s\",\"entry\":%.8f,\"sl\":0,\"tp\":0,\"volume\":%.4f,\"profit\":%.2f,\"outcome\":\"CLOSED\",\"opened_at\":0,\"closed_at\":%I64d}",
         dealTicket,dealTicket,JsonEscape(sym),dir,price,vol,NormalizeDouble(profit,2),closedAt
      );
      count++;
   }

   if(count<=0 || tradesJson==g_lastHistoryDigest) return;
   string body="{\"replace\":false,\"trades\":["+tradesJson+"]}";
   string response; int status;
   if(HttpRequest("POST","/api/mt5/history",body,response,status))
      g_lastHistoryDigest=tradesJson;
   else
      Print("[HISTORY] Real history sync failed. HTTP=",status," response=",response);
}

int OnInit()
{
   if(StringFind(ServerBaseURL,"http://127.0.0.1")!=0 && StringFind(ServerBaseURL,"https://")!=0)
   {
      Print("Use localhost or HTTPS server URL.");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(ApiKey=="" || ApiKey=="SET_A_LONG_RANDOM_API_KEY")
   {
      Print("[SERVER] Set ApiKey privately in EA inputs.");
      return INIT_PARAMETERS_INCORRECT;
   }
   ResetDailyCountersIfNeeded();
   EventSetTimer(1);
   RenderConnectionComment();
   Print("ServerConnector v1.65 initialized. Market Watch auto-sync enabled without re-selecting hidden symbols.");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   Comment("");
}

void OnTick()
{
   BufferTick(_Symbol);
}

void OnTimer()
{
   ResetDailyCountersIfNeeded();
   BufferAllTicks();
   // Tick se duoc gui kem request nen; neu khong co request nen thi FlushBufferedTicks() ben duoi gui rieng.

   if(Due(g_lastHeartbeat, MathMax(5,HeartbeatSeconds))) SendHeartbeat();

   if(EnableCommissionSync && Due(g_lastCommissionPost, MathMax(60,CommissionSyncSeconds)))
   {
      g_lastCommissionPost=GetTickCount64();
      PublishCommissionSnapshot();
   }

   if(EnableChartCandleFeed) PublishChartCandles();
   FlushBufferedTicks();

   if(EnableRealHistorySync && Due(g_lastHistoryPost, MathMax(5,HistorySyncSeconds)))
   {
      g_lastHistoryPost=GetTickCount64();
      PublishRealHistory();
   }

   if(Due(g_lastPoll, MathMax(1,PollSeconds)))
   {
      g_lastPoll=GetTickCount64();
      PublishScanStatus();
      PublishMarketWatchList();
      PublishTodaySignals();
      ImportDivergenceQueue();
      ImportLegacyDivergenceSignal();
   }

   RenderConnectionComment();
}

//+------------------------------------------------------------------+
//|                   RSI_Divergence_Realtime_Pro.mq5                |
//|   Professional Realtime Divergence - Score System + Clean Extreme|
//|   Version 2.00  |  Giữ nguyên kiến trúc + nâng cấp chất lượng RT |
//+------------------------------------------------------------------+
#property copyright "Copyright 2026"
#property link      "https://www.mql5.com"
#property version   "2.00"
#property indicator_chart_window
#property indicator_buffers 1
#property indicator_plots   1
#property indicator_type1   DRAW_NONE

//+------------------------------------------------------------------+
//| INPUT PARAMETERS                                                 |
//+------------------------------------------------------------------+
string ExpiryDate = "2099.12.30";
datetime expiry = StringToTime(ExpiryDate);
string P = "DBL_";
#define MS_BARS_DEFAULT 100

input bool EnableM15 = true;
input bool EnableH1  = true;

input bool EnableTimeFilter = true;
input int  ScanStartHour = 7;
input int  ScanEndHour = 23;

input bool EnableNewsFilter = true;
input string GV_NewsBlockedName = "GV_NewsFilter_Blocked";
input int NewsCheckIntervalSeconds = 30;
input bool EnablePushNotify = true;
input int NotifyCooldownMinutes = 5;
input double VolumeAutoRatio = 1.2;
input int MS_SwingBars = 3;
input int VolumeLookbackBars = 1;
input bool RT_RequireMonotonicMove = true;
input int RT_ConsecutiveBars = 1;
input bool EnableSignalOutput = true;
input int SignalExpirySeconds = 300;
input int RTPrintCooldownSeconds = 60;
input double RT_RetrackATRMultiplier = 0.3;
input string ExcludeSymbols = "";
input int    MaxQuoteAgeSeconds    = 600;

input group "=== Khoang cach & vung RSI cua phan ky ==="
input int    MinDivBars            = 5;
input int    MaxDivBars            = 60;
input double MinRSIDiff            = 3.0;
input double SellMinRSI            = 60.0;
input double BuyMaxRSI             = 40.0;
input double RTSellMinCurrentRSI   = 45.0;   // siết nhẹ hơn bản cũ
input double RTBuyMaxCurrentRSI    = 55.0;
input bool   RT_EnableHidden       = false;

input group "=== Loc chat luong tin hieu ==="
input int    SweepLookbackBars     = 20;
input int    SignalCooldownBars    = 8;
input bool   ShowOnlyStrongRT      = true;
input int    MinStrongScore        = 72;     // NEW: Điểm tối thiểu để thành STRONG
input int    MinDisplayScore       = 55;     // NEW: Điểm tối thiểu để hiện trên panel

input group "=== Loc xu huong theo phien ==="
input bool   EnableTrendFilter        = true;
input string SessionStartHours        = "6";
input int    CounterTrendWaitHours    = 2;
input double TrendMinBodyRatio        = 0.4;
input int    TrendMinDayBars          = 8;

input group "=== Xac nhan Reject ==="
input bool   RejectOnCandleClose   = false;
input int    RejectMaxBarsAfter    = 2;      // nới nhẹ so với bản cũ
input double RejectMinWickRatio    = 0.45;
input double RejectMinRangeATR     = 0.28;
input double RejectMinBreakATR     = 0.04;
input double RejectMinCloseBackATR = 0.015;
input bool   RejectRequireCloseDiv = false;

input group "=== Direct EA Signal ==="
input bool   PublishToDirectEA_GV    = true;
input bool   SendOnlyStrongSignal    = true;
input int    EaResendSeconds         = 30;

//+------------------------------------------------------------------+
//| GLOBAL & STRUCTS                                                 |
//+------------------------------------------------------------------+
int      g_brokerToGMTOffset     = 0;
datetime g_lastBrokerOffsetSync  = 0;
datetime g_lastScanM15           = 0, g_lastScanH1 = 0;
datetime g_todayStartGMT7        = 0;

struct SSymbolTFData
{
   string sym; ENUM_TIMEFRAMES tf; string tfStr; int rsiHandle; int atrHandle;
   datetime lastBullNotifyBar, lastBearNotifyBar, lastBullNotifyTime, lastBearNotifyTime;
   double bearSL, bullSL; datetime bearSLTime, bullSLTime;
   double maxVolBear, maxVolBull;
   double prevHighPrice, lastHighPrice, prevHighRSI, lastHighRSI;
   datetime prevHighTime, lastHighTime;
   double prevLowPrice, lastLowPrice, prevLowRSI, lastLowRSI;
   datetime prevLowTime, lastLowTime;
   int lastHighShift, lastLowShift; double rsiBuf[];
   string histBearDisplay, histBullDisplay; datetime histBearTime, histBullTime;
   datetime lastStrongSignalPrintTime; string lastStrongSignalKey;
   string lastDirectEaSignalKey; datetime lastDirectEaSignalTime;
   string lastSentSignalKey; datetime lastSentSignalTime;

   double lastBearRegRTPrice, lastBearHidRTPrice, lastBullRegRTPrice, lastBullHidRTPrice;
   datetime lastBearRegRTTime, lastBearHidRTTime, lastBullRegRTTime, lastBullHidRTTime;
   datetime firedBearReg, firedBearHid, firedBullReg, firedBullHid;

   // NEW
   datetime lastBarTime;
   double   lastCloseForRT;
};

struct SPivot { int shift; double price; double rsi; datetime time; };
struct SRTLine { string text; datetime time; bool isToday; int score; };
struct STodaySignal { string sym, tfStr, type, divType, signalType; datetime time, time1, time2; double price1, price2, rsi1, rsi2; };

struct SHudConfig
{
   bool enabled, showHeader, showFeatures, showRT, showHist, showToday;
   int  fontRT, fontHist, fontToday, fontHeader, startX, topMargin;
};

SSymbolTFData arrSymTF[];
STodaySignal g_todaySignals[];
int g_todaySignalCount = 0;
datetime g_lastUpdateTime = 0;
int g_heartbeatCounter = 0;
bool g_heartbeatState = false;
uint g_lastScanDurationMs = 0;
color g_statusColor = clrDimGray;
string g_statusText = "KHỞI TẠO...";
string g_latestRTSignal = "";
bool g_firstScanDone = false;
int g_sessionHours[];
string g_trendBlockKeys = "";
uint g_lastScanTick = 0;
string g_latestPanel = "";
int g_closedMarkets = 0;
datetime g_initTime = 0;
datetime g_lastRTPrintTime = 0;
int g_lastRTCount = 0;
bool g_isNewsBlocked = false;
datetime g_lastNewsCheckTime = 0;

//+------------------------------------------------------------------+
//| FORWARD DECLARATIONS                                             |
//+------------------------------------------------------------------+
void SyncBrokerGMTOffset(bool force = false);
datetime TimeGMT7();
datetime ServerTimeToGMT7(datetime serverTime);
datetime GetGMT7Now();
void UpdateTodayBounds();
bool IsInScanTime();
bool IsNewsFilterEnabledEffective();
bool IsNewsSafe();
void GetEnabledTimeframes(ENUM_TIMEFRAMES &tfs[], string &tfStrs[]);
double GetATRValue(int idx, string sym, ENUM_TIMEFRAMES tf, int period);
double GetCurrentSpreadPrice(string sym);
ENUM_TIMEFRAMES StringToEnum(string tfStr);
bool IsSymbolExcluded(string sym);
bool IsInTradeTime(datetime signalTime);
bool GetGvBool(string name, bool defVal);
bool IsHourAllowed(int h);
bool IsRejection(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular, double level, int extShift, datetime oldTime, double &rejectScore);
bool IsTimeFilterEnabledEffective();
int GetGvInt(string name, int defVal);
int GetSymbolTFIndex(string s, ENUM_TIMEFRAMES tf);
int InitSymTF(string sym, ENUM_TIMEFRAMES tf, string tfStr);
void ProcessSymbolTF(int idx, SRTLine &rtLines[], int &rtCount, string &histLines[], datetime &histTimes[], int &histCount);
int CollectPivots(string sym, ENUM_TIMEFRAMES tf, double &buf[], bool isHigh, SPivot &pivots[]);
bool IsSweepExtreme(string sym, ENUM_TIMEFRAMES tf, bool isBear, int shift, double price);
bool IsHistPairDivergence(string sym, ENUM_TIMEFRAMES tf, SPivot &pivots[], int k, bool isBear, bool &isReg, double &vol);
bool IsTrendAllowed(string sym, ENUM_TIMEFRAMES tf, bool isBear, datetime extTime, datetime oldTime, int &trendBonus);
bool IsRTQualified(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular, int shift, double price, datetime extTime, datetime firedTime, double level, datetime oldTime);
bool FindDivergence(string sym, ENUM_TIMEFRAMES tf, double &buf[], bool isBear, bool isRegular, int newShift, double newPrice, double newRSI, SPivot &pivots[], bool needMonotonic, SPivot &refPv);
double GetRSI(double &buf[], int shift);
bool IsRSISwingHigh(double &buf[], int shift);
bool IsRSISwingLow(double &buf[], int shift);
double GetVolumeRatioAtShift(string sym, int shift, ENUM_TIMEFRAMES tf);
bool CheckMiddleValid(string sym, ENUM_TIMEFRAMES tf, int shift2, int shift1, datetime refTime, bool isHigh);
bool IsMonotonicStructure(string sym, ENUM_TIMEFRAMES tf, int shiftNew, int shiftOld, bool isBearish);
double CalcVolumeRatio(string sym, ENUM_TIMEFRAMES tf, int shift, int bars, int maLen);
bool IsReversalCandle(string sym, ENUM_TIMEFRAMES tf, int shift);
bool ShouldRetrack(int idx, double currentPrice, double lastTrackedPrice, string sym, ENUM_TIMEFRAMES tf, datetime currentBarTime, datetime lastTrackedBarTime);
void AddTodaySignal(string sym, string tfStr, string type, string divType, string signalType, datetime time1, datetime time2, double price1, double price2, double rsi1, double rsi2);
void ClearOldTodaySignals();
string BuildTodaySignalsDisplay();
void Draw(string divergenceComment);
void UpdMsg(string n, string t, int x, int y, color c, int fontSize = 11, bool isBold = false);
void Cleanup(int validLineCount);
void ClearAll();
void SendDivergenceNotify(string sym, string tfStr, string divType, string direction, string timeStr);
void WriteHistoricalDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2, double volRatio);
void WriteRTDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2);
void ClearInactiveRTDivergence(string sym, string tfStr, ENUM_TIMEFRAMES tf);
void ClearAllDivergenceData(string sym, string tfStr);
void CleanupOldSignals();
void PrintStrongSignalOnce(SSymbolTFData &data, string sym, string tfStr, string type, string divType, double entryPrice, double slPrice, datetime signalTime, string signalKey);
void PrintRTSignalChange(int currentRTCount, string comment);
void WriteStrongSignalToGV(string sym, string tfStr, string type, double entryPrice, double slPrice, double highPrice, double lowPrice, bool isStrong, string divType, datetime signalTime, double score = 0);
void PublishScanSymbols(string symbols);
void PublishTodaySignals();
void CleanupInvalidRTTodaySignals();
bool IsValidSLForDirection(string type, double entryPrice, double slPrice);
void PublishDirectSignalToEA_GV(int idx, string sym, ENUM_TIMEFRAMES tf, string side, string orderType, double entryPrice, double slPrice, double tpPrice, datetime signalTime, string signalKey);
void EmitRealtimeSignal(int idx, string sym, ENUM_TIMEFRAMES tf, string tfStr, string side, string divType, bool isStrong, double entryPrice, double slPrice, double tpPrice, double refPrice1, double refPrice2, double volRatio, datetime signalTime, string signalKey, int score);

//+------------------------------------------------------------------+
//| SCORE SYSTEM (NEW)                                               |
//+------------------------------------------------------------------+
int CalculateRTScore(bool isBear, bool isRegular, double rsiDiff, double volRatio,
                     double rejectScore, int trendBonus, int distanceBars, double currentRSI)
{
   int score = 0;

   // 1. Độ mạnh phân kỳ RSI (0-25)
   double rsiStrength = MathMin(rsiDiff / 12.0, 1.0);
   score += (int)(rsiStrength * 25);

   // 2. Volume (0-20)
   double volStrength = MathMin((volRatio - 1.0) / 1.5, 1.0);
   if(volRatio >= VolumeAutoRatio) score += (int)(volStrength * 20);

   // 3. Rejection quality (0-30)
   score += (int)(rejectScore * 30);

   // 4. Trend alignment (0-15)
   score += trendBonus;   // 0, 8 hoặc 15

   // 5. Distance quality (0-10)
   if(distanceBars >= 8 && distanceBars <= 35) score += 10;
   else if(distanceBars >= 5 && distanceBars <= 50) score += 6;
   else score += 2;

   // 6. Vùng RSI hiện tại (bonus/phạt nhẹ)
   if(isBear && currentRSI >= 60) score += 5;
   if(!isBear && currentRSI <= 40) score += 5;
   if(isBear && currentRSI < 48) score -= 8;
   if(!isBear && currentRSI > 52) score -= 8;

   return MathMax(0, MathMin(100, score));
}

//+------------------------------------------------------------------+
//| DIRECT EA + EMIT                                                 |
//+------------------------------------------------------------------+
void PublishDirectSignalToEA_GV(int idx, string sym, ENUM_TIMEFRAMES tf,
                                string side, string orderType,
                                double entryPrice, double slPrice, double tpPrice,
                                datetime signalTime, string signalKey)
{
   if(!PublishToDirectEA_GV) return;
   if(entryPrice <= 0 || slPrice <= 0) return;
   if(!IsValidSLForDirection(side, entryPrice, slPrice)) return;

   datetime nowGmt7 = TimeGMT7();
   if(idx >= 0 && idx < ArraySize(arrSymTF))
   {
      if(signalKey == arrSymTF[idx].lastDirectEaSignalKey &&
         (nowGmt7 - arrSymTF[idx].lastDirectEaSignalTime) < MathMax(1, EaResendSeconds))
         return;
      arrSymTF[idx].lastDirectEaSignalKey = signalKey;
      arrSymTF[idx].lastDirectEaSignalTime = nowGmt7;
   }

   string symUp = sym;
   StringToUpper(symUp);
   string pfx = "GV_IND_" + symUp + "_";

   long symSeq = (long)GlobalVariableGet(pfx + "SEQ") + 1;
   double otCode = 0.0;
   if(orderType == "BUY_LIMIT") otCode = 1.0;
   else if(orderType == "SELL_LIMIT") otCode = 2.0;

   datetime sigTimeGmt7 = (signalTime > 0) ? ServerTimeToGMT7(signalTime) : nowGmt7;
   ENUM_TIMEFRAMES effectiveTf = (tf != PERIOD_CURRENT) ? tf :
      ((idx >= 0 && idx < ArraySize(arrSymTF)) ? arrSymTF[idx].tf : PERIOD_M15);

   GlobalVariableSet(pfx + "TF",         (double)effectiveTf);
   GlobalVariableSet(pfx + "TIME",       (double)sigTimeGmt7);
   GlobalVariableSet(pfx + "DIR",        (side == "BUY") ? 1.0 : -1.0);
   GlobalVariableSet(pfx + "ORDER_TYPE", otCode);
   GlobalVariableSet(pfx + "ENTRY",      entryPrice);
   GlobalVariableSet(pfx + "SL",         slPrice);
   GlobalVariableSet(pfx + "TP",         tpPrice);
   GlobalVariableSet(pfx + "UPDATED",    (double)nowGmt7);
   GlobalVariableSet(pfx + "SEQ",        (double)symSeq);

   long totalSeq = (long)GlobalVariableGet("GV_IND_SIG_SEQ") + 1;
   GlobalVariableSet("GV_IND_SIG_SEQ", (double)totalSeq);
}

void EmitRealtimeSignal(int idx, string sym, ENUM_TIMEFRAMES tf, string tfStr,
                        string side, string divType, bool isStrong,
                        double entryPrice, double slPrice, double tpPrice,
                        double refPrice1, double refPrice2, double volRatio,
                        datetime signalTime, string signalKey, int score)
{
   if(SendOnlyStrongSignal && !isStrong) return;
   if(entryPrice <= 0 || slPrice <= 0) return;
   if(!IsValidSLForDirection(side, entryPrice, slPrice)) return;

   PublishDirectSignalToEA_GV(idx, sym, tf, side, "MARKET", entryPrice, slPrice, tpPrice, signalTime, signalKey);
}

//+------------------------------------------------------------------+
//| HUD + TIME + NEWS (giữ nguyên)                                   |
//+------------------------------------------------------------------+
bool GetGvBool(string name, bool defVal)
{
   if(!GlobalVariableCheck(name)) return defVal;
   return (GlobalVariableGet(name) >= 0.5);
}

int GetGvInt(string name, int defVal)
{
   if(!GlobalVariableCheck(name)) return defVal;
   return (int)MathRound(GlobalVariableGet(name));
}

SHudConfig GetHudConfig()
{
   SHudConfig cfg;
   cfg.enabled      = GetGvBool("GV_HUD_ENABLED", true);
   cfg.showHeader   = GetGvBool("GV_HUD_SHOW_HEADER", true);
   cfg.showFeatures = GetGvBool("GV_HUD_SHOW_FEATURES", true);
   cfg.showRT       = GetGvBool("GV_HUD_SHOW_RT", true);
   cfg.showHist     = GetGvBool("GV_HUD_SHOW_HIST", true);
   cfg.showToday    = GetGvBool("GV_HUD_SHOW_TODAY", true);
   cfg.fontRT       = MathMax(7, MathMin(24, GetGvInt("GV_HUD_FONT_RT", 11)));
   cfg.fontHist     = MathMax(7, MathMin(24, GetGvInt("GV_HUD_FONT_HIST", 10)));
   cfg.fontToday    = MathMax(7, MathMin(24, GetGvInt("GV_HUD_FONT_TODAY", 9)));
   cfg.fontHeader   = MathMax(7, MathMin(24, GetGvInt("GV_HUD_FONT_HEADER", 9)));
   cfg.startX       = MathMax(0, GetGvInt("GV_HUD_START_X", 15));
   cfg.topMargin    = MathMax(0, GetGvInt("GV_HUD_TOP_MARGIN", 20));
   return cfg;
}

void SyncBrokerGMTOffset(bool force)
{
   datetime now = TimeCurrent();
   if(!force && g_lastBrokerOffsetSync > 0 && (now - g_lastBrokerOffsetSync) < 300) return;
   datetime gt = TimeGMT();
   datetime st = TimeTradeServer();
   if(st <= 0) st = now;
   if(gt > 0 && st > 0)
   {
      int rawDiff = (int)(st - gt);
      int roundedHours = (int)MathRound((double)rawDiff / 3600.0);
      g_brokerToGMTOffset = roundedHours * 3600;
      g_lastBrokerOffsetSync = now;
   }
}

datetime TimeGMT7()
{
   datetime gt = TimeGMT();
   if(gt > 0) return gt + 7 * 3600;
   SyncBrokerGMTOffset(false);
   datetime st = TimeTradeServer();
   if(st <= 0) st = TimeCurrent();
   return (st - g_brokerToGMTOffset) + 7 * 3600;
}

datetime ServerTimeToGMT7(datetime serverTime)
{
   if(serverTime <= 0) return 0;
   SyncBrokerGMTOffset(false);
   return (serverTime - g_brokerToGMTOffset) + 7 * 3600;
}

datetime GetGMT7Now() { return TimeGMT7(); }

void UpdateTodayBounds()
{
   datetime n = TimeGMT7();
   g_todayStartGMT7 = n - (n % 86400);
}

bool IsHourAllowed(int h)
{
   int start = GetGvInt("GV_Dash_TradingStartHour", ScanStartHour);
   int end   = GetGvInt("GV_Dash_TradingEndHour", ScanEndHour);
   if(start <= end) return (h >= start && h < end);
   return (h >= start || h < end);
}

bool IsTimeFilterEnabledEffective() { return GetGvBool("GV_Dash_TimeFilterEnabled", EnableTimeFilter); }

bool IsMarketOpen(string sym)
{
   if(MaxQuoteAgeSeconds <= 0) return true;
   datetime lastQuote = (datetime)SymbolInfoInteger(sym, SYMBOL_TIME);
   datetime serverNow = TimeTradeServer();
   if(lastQuote <= 0) return false;
   return (serverNow <= 0 || serverNow - lastQuote <= MaxQuoteAgeSeconds);
}

bool IsInScanTime()
{
   if(!IsTimeFilterEnabledEffective()) return true;
   SyncBrokerGMTOffset(false);
   datetime n = TimeGMT7();
   MqlDateTime dt;
   TimeToStruct(n, dt);
   return IsHourAllowed(dt.hour);
}

bool IsNewsFilterEnabledEffective()
{
   if(!EnableNewsFilter) return false;
   return GetGvBool("GV_Dash_NewsFilterEnabled", true);
}

bool IsNewsSafe()
{
   if(!IsNewsFilterEnabledEffective()) return true;
   if(!GlobalVariableCheck(GV_NewsBlockedName)) return true;
   return (GlobalVariableGet(GV_NewsBlockedName) < 0.5);
}

bool IsInTradeTime(datetime signalTime)
{
   if(!IsTimeFilterEnabledEffective()) return true;
   datetime gmt7Time = ServerTimeToGMT7(signalTime);
   MqlDateTime dt; TimeToStruct(gmt7Time, dt);
   return IsHourAllowed(dt.hour);
}

//+------------------------------------------------------------------+
//| HELPERS                                                          |
//+------------------------------------------------------------------+
void GetEnabledTimeframes(ENUM_TIMEFRAMES &tfs[], string &tss[])
{
   ArrayResize(tfs, 0); ArrayResize(tss, 0);
   if(EnableM15) { int i = ArraySize(tfs); ArrayResize(tfs, i+1); ArrayResize(tss, i+1); tfs[i] = PERIOD_M15; tss[i] = "M15"; }
   if(EnableH1)  { int i = ArraySize(tfs); ArrayResize(tfs, i+1); ArrayResize(tss, i+1); tfs[i] = PERIOD_H1;  tss[i] = "H1"; }
}

double GetATRValue(int idx, string sym, ENUM_TIMEFRAMES tf, int p)
{
   if(idx < 0 || idx >= ArraySize(arrSymTF)) return 0;
   if(arrSymTF[idx].atrHandle == INVALID_HANDLE)
      arrSymTF[idx].atrHandle = iATR(sym, tf, p);
   int h = arrSymTF[idx].atrHandle;
   if(h == INVALID_HANDLE) return 0;
   double b[]; ArraySetAsSeries(b, true);
   if(CopyBuffer(h, 0, 0, 1, b) <= 0) return 0;
   return (b[0] > 0 && MathIsValidNumber(b[0])) ? b[0] : 0;
}

double GetCurrentSpreadPrice(string sym)
{
   double ask = SymbolInfoDouble(sym, SYMBOL_ASK);
   double bid = SymbolInfoDouble(sym, SYMBOL_BID);
   if(ask > 0 && bid > 0 && ask >= bid) return (ask - bid);
   long sprPts = SymbolInfoInteger(sym, SYMBOL_SPREAD);
   double pt = SymbolInfoDouble(sym, SYMBOL_POINT);
   if(sprPts > 0 && pt > 0) return (double)sprPts * pt;
   return 0.0;
}

ENUM_TIMEFRAMES StringToEnum(string ts)
{
   if(ts == "M15") return PERIOD_M15;
   if(ts == "H1")  return PERIOD_H1;
   if(ts == "H4")  return PERIOD_H4;
   if(ts == "D1")  return PERIOD_D1;
   return PERIOD_CURRENT;
}

bool IsSymbolExcluded(string sym)
{
   if(ExcludeSymbols == "") return false;
   string upperSym = sym; StringToUpper(upperSym);
   string excludeList[]; int count = StringSplit(ExcludeSymbols, ',', excludeList);
   for(int i = 0; i < count; i++)
   {
      string exclude = excludeList[i]; StringTrimLeft(exclude); StringTrimRight(exclude); StringToUpper(exclude);
      if(exclude != "" && StringFind(upperSym, exclude) >= 0) return true;
   }
   return false;
}

bool IsRejection(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular,
                 double level, int extShift, datetime oldTime, double &rejectScore)
{
   rejectScore = 0.0;
   int confirm = RejectOnCandleClose ? 1 : 0;
   if(extShift < confirm || extShift > confirm + MathMax(0, RejectMaxBarsAfter)) return false;

   double atr = GetATRValue(idx, sym, tf, 14);
   if(atr <= 0) return false;

   double o = iOpen(sym, tf, confirm);
   double c = iClose(sym, tf, confirm);
   if(o <= 0 || c <= 0) return false;
   if(isBear ? (c >= o) : (c <= o)) return false;

   double hi = iHigh(sym, tf, confirm confirm), lo = iLow(sym, tf, confirm);
   for(int i = confirm + 1; i <= extShift; i++)
   {
      hi = MathMax(hi, iHigh(sym, tf, i));
      lo = MathMin(lo, iLow(sym, tf, i));
   }
   double range = hi - lo;
   if(range <= 0 || range < atr * RejectMinRangeATR) return false;

   double pullback = isBear ? (hi - c) / range : (c - lo) / range;
   if(pullback < RejectMinWickRatio) return false;

   // Tính điểm Rejection (0.0 - 1.0)
   double wickScore = MathMin(pullback / 0.85, 1.0);
   double rangeScore = MathMin(range / (atr * 0.9), 1.0);
   rejectScore = wickScore * 0.6 + rangeScore * 0.4;

   if(isRegular)
   {
      double sweep = isBear ? (iHigh(sym, tf, extShift) - level) : (level - iLow(sym, tf, extShift));
      double back  = isBear ? (level - c) : (c - level);
      if(sweep < atr * RejectMinBreakATR || back < atr * RejectMinCloseBackATR) return false;
      rejectScore = MathMin(rejectScore + 0.15, 1.0);
   }
   else
   {
      if(isBear ? (hi >= level) : (lo <= level)) return false;
   }

   if(RejectRequireCloseDiv)
   {
      double closeNew = iClose(sym, tf, extShift);
      double closeOld = iClose(sym, tf, iBarShift(sym, tf, oldTime, false));
      bool wantHigher = (isBear == isRegular);
      if(wantHigher ? (closeNew <= closeOld) : (closeNew >= closeOld)) return false;
   }
   return true;
}

bool IsValidSLForDirection(string type, double entryPrice, double slPrice)
{
   if(entryPrice <= 0 || slPrice <= 0) return false;
   if(type == "SELL") return (slPrice > entryPrice);
   if(type == "BUY")  return (slPrice < entryPrice);
   return false;
}

//+------------------------------------------------------------------+
//| RSI & VOLUME                                                     |
//+------------------------------------------------------------------+
double GetRSI(double &buf[], int shift)
{
   if(shift < 0 || shift >= ArraySize(buf)) return -1;
   return buf[shift];
}

bool IsRSISwingHigh(double &buf[], int shift)
{
   double center = GetRSI(buf, shift);
   if(center < 0) return false;
   for(int i = 1; i <= MS_SwingBars; i++)
   {
      double left = GetRSI(buf, shift + i);
      double right = GetRSI(buf, shift - i);
      if(left < 0 || right < 0) return false;
      if(center <= left || center <= right) return false;
   }
   return true;
}

bool IsRSISwingLow(double &buf[], int shift)
{
   double center = GetRSI(buf, shift);
   if(center < 0) return false;
   for(int i = 1; i <= MS_SwingBars; i++)
   {
      double left = GetRSI(buf, shift + i);
      double right = GetRSI(buf, shift - i);
      if(left < 0 || right < 0) return false;
      if(center >= left || center >= right) return false;
   }
   return true;
}

bool IsSweepExtreme(string sym, ENUM_TIMEFRAMES tf, bool isBear, int shift, double price)
{
   for(int i = shift + 1; i <= shift + SweepLookbackBars; i++)
   {
      double v = isBear ? iHigh(sym, tf, i) : iLow(sym, tf, i);
      if(v <= 0) continue;
      if(isBear ? (v > price) : (v < price)) return false;
   }
   return true;
}

bool IsRTQualified(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular, int shift, double price,
                   datetime extTime, datetime firedTime, double level, datetime oldTime)
{
   if(isRegular && !IsSweepExtreme(sym, tf, isBear, shift, price)) return false;
   int dummyBonus = 0;
   if(!IsTrendAllowed(sym, tf, isBear, extTime, oldTime, dummyBonus)) return false;
   if(firedTime == extTime) return true;
   if(SignalCooldownBars > 0 && firedTime > 0)
   {
      int firedShift = iBarShift(sym, tf, firedTime, false);
      if(firedShift >= 0 && firedShift - shift < SignalCooldownBars) return false;
   }
   return true;
}

int CollectPivots(string sym, ENUM_TIMEFRAMES tf, double &buf[], bool isHigh, SPivot &pivots[])
{
   int count = 0, lastShift = 100000;
   ArrayResize(pivots, 0, MS_BARS_DEFAULT);
   for(int shift = MS_BARS_DEFAULT - 1; shift >= MS_SwingBars; shift--)
   {
      bool isSwing = isHigh ? IsRSISwingHigh(buf, shift) : IsRSISwingLow(buf, shift);
      if(!isSwing || lastShift - shift < MS_SwingBars) continue;

      double price = isHigh ? iHigh(sym, tf, shift) : iLow(sym, tf, shift);
      for(int k = shift - 1; k <= shift + 1; k += 2)
      {
         double v = isHigh ? iHigh(sym, tf, k) : iLow(sym, tf, k);
         if(v <= 0) continue;
         price = isHigh ? MathMax(price, v) : MathMin(price, v);
      }
      if(price <= 0) continue;

      ArrayResize(pivots, count + 1, MS_BARS_DEFAULT);
      pivots[count].shift = shift;
      pivots[count].price = price;
      pivots[count].rsi   = GetRSI(buf, shift);
      pivots[count].time  = iTime(sym, tf, shift);
      lastShift = shift;
      count++;
   }
   return count;
}

bool FindDivergence(string sym, ENUM_TIMEFRAMES tf, double &buf[], bool isBear, bool isRegular,
                    int newShift, double newPrice, double newRSI, SPivot &pivots[], bool needMonotonic, SPivot &refPv)
{
   if(newShift < 0 || newPrice <= 0 || newRSI < 0) return false;
   bool priceMustRise = (isBear == isRegular);

   for(int j = ArraySize(pivots) - 1; j >= 0; j--)
   {
      int distance = pivots[j].shift - newShift;
      if(distance < MathMax(1, MinDivBars)) continue;
      if(distance > MaxDivBars) break;

      double oldPrice = pivots[j].price, oldRSI = pivots[j].rsi;
      if(priceMustRise ? (newPrice <= oldPrice) : (newPrice >= oldPrice)) continue;
      if(priceMustRise ? (oldRSI - newRSI < MinRSIDiff) : (newRSI - oldRSI < MinRSIDiff)) continue;
      if(isBear ? (MathMax(oldRSI, newRSI) < SellMinRSI) : (MathMin(oldRSI, newRSI) > BuyMaxRSI)) continue;

      double priceBound = isBear ? MathMax(oldPrice, newPrice) : MathMin(oldPrice, newPrice);
      double rsiBound   = isBear ? MathMax(oldRSI, newRSI) + 1.0 : MathMin(oldRSI, newRSI) - 1.0;
      bool middleOk = true;
      for(int i = newShift + 1; i < pivots[j].shift; i++)
      {
         double p = isBear ? iHigh(sym, tf, i) : iLow(sym, tf, i);
         double r = GetRSI(buf, i);
         if(isBear ? (p > priceBound || r > rsiBound) : (p < priceBound || r < rsiBound))
         { middleOk = false; break; }
      }
      if(!middleOk) continue;
      if(needMonotonic && !IsMonotonicStructure(sym, tf, newShift, pivots[j].shift, isBear)) continue;

      refPv = pivots[j];
      return true;
   }
   return false;
}

bool IsHistPairDivergence(string sym, ENUM_TIMEFRAMES tf, SPivot &pivots[], int k, bool isBear, bool &isReg, double &vol)
{
   if(k < 1 || k >= ArraySize(pivots)) return false;
   double p1 = pivots[k - 1].price, p2 = pivots[k].price;
   double r1 = pivots[k - 1].rsi,   r2 = pivots[k].rsi;
   bool reg = isBear ? (p2 > p1 && r2 < r1) : (p2 < p1 && r2 > r1);
   bool hid = isBear ? (p2 < p1 && r2 > r1) : (p2 > p1 && r2 < r1);
   if(!reg && !hid) return false;

   double bound = isBear ? MathMax(p1, p2) : MathMin(p1, p2);
   for(int i = pivots[k].shift + 1; i < pivots[k - 1].shift; i++)
   {
      double v = isBear ? iHigh(sym, tf, i) : iLow(sym, tf, i);
      if(isBear ? (v > bound) : (v < bound)) return false;
   }

   vol = GetVolumeRatioAtShift(sym, pivots[k].shift, tf);
   if(vol < VolumeAutoRatio) return false;
   isReg = reg;
   return true;
}

//--- Trend Filter ---
void InitSessionHours()
{
   ArrayResize(g_sessionHours, 0);
   string parts[];
   int n = StringSplit(SessionStartHours, ',', parts);
   int last = -1;
   for(int i = 0; i < n; i++)
   {
      StringTrimLeft(parts[i]); StringTrimRight(parts[i]);
      if(parts[i] == "") continue;
      int h = (int)StringToInteger(parts[i]);
      if(h <= last || h > 23) continue;
      int size = ArraySize(g_sessionHours);
      ArrayResize(g_sessionHours, size + 1);
      g_sessionHours[size] = h;
      last = h;
   }
   if(ArraySize(g_sessionHours) == 0)
   {
      ArrayResize(g_sessionHours, 1);
      g_sessionHours[0] = 6;
   }
}

long TradingDayId(datetime serverTime)
{
   return ((long)ServerTimeToGMT7(serverTime) - g_sessionHours[0] * 3600) / 86400;
}

long SessionId(datetime serverTime, long &secondsSinceOpen)
{
   long shifted = (long)ServerTimeToGMT7(serverTime) - g_sessionHours[0] * 3600;
   long inDay = shifted % 86400;
   int index = 0;
   for(int i = 1; i < ArraySize(g_sessionHours); i++)
      if(inDay >= (g_sessionHours[i] - g_sessionHours[0]) * 3600) index = i;
   secondsSinceOpen = inDay - (g_sessionHours[index] - g_sessionHours[0]) * 3600;
   return (shifted / 86400) * 100 + index;
}

int PrevDayTrend(string sym, datetime at)
{
   MqlRates rates[];
   ArraySetAsSeries(rates, true);
   int total = CopyRates(sym, PERIOD_H1, 0, 240, rates);
   if(total <= 0) return 0;

   long currentDay = TradingDayId(at);
   long day = -1;
   int bars = 0;
   double dayOpen = 0, dayClose = 0, dayHigh = 0, dayLow = 0;
   for(int i = 0; i < total; i++)
   {
      long d = TradingDayId(rates[i].time);
      if(d >= currentDay) continue;
      if(d != day)
      {
         if(bars >= TrendMinDayBars) break;
         day = d;
         bars = 0;
         dayClose = rates[i].close;
         dayHigh = rates[i].high;
         dayLow = rates[i].low;
      }
      dayOpen = rates[i].open;
      dayHigh = MathMax(dayHigh, rates[i].high);
      dayLow = MathMin(dayLow, rates[i].low);
      bars++;
   }
   if(bars < TrendMinDayBars || dayHigh <= dayLow) return 0;
   if(MathAbs(dayClose - dayOpen) / (dayHigh - dayLow) < TrendMinBodyRatio) return 0;
   return dayClose > dayOpen ? 1 : -1;
}

bool IsTrendAllowed(string sym, ENUM_TIMEFRAMES tf, bool isBear, datetime extTime, datetime oldTime, int &trendBonus)
{
   trendBonus = 0;
   if(!EnableTrendFilter) { trendBonus = 8; return true; }

   int trend = PrevDayTrend(sym, extTime);
   bool counter = (isBear && trend > 0) || (!isBear && trend < 0);

   if(!counter)
   {
      trendBonus = (trend != 0) ? 15 : 8;  // cùng chiều được điểm cao
      return true;
   }

   // Ngược xu hướng
   long newAge = 0, oldAge = 0;
   long newSession = SessionId(extTime, newAge);
   long oldSession = SessionId(oldTime, oldAge);
   if(oldSession != newSession) return false;
   if(newAge < CounterTrendWaitHours * 3600) return false;

   trendBonus = 5; // ngược xu hướng nhưng đủ điều kiện vẫn cho điểm thấp
   return true;
}

double GetVolumeRatioAtShift(string sym, int shift, ENUM_TIMEFRAMES tf)
{
   int bars = Bars(sym, tf);
   if(shift < 0 || shift >= bars) return 0;
   const int MA_LEN = 11;
   double bestVolRatio = 0;
   bestVolRatio = MathMax(bestVolRatio, CalcVolumeRatio(sym, tf, shift, bars, MA_LEN));
   if(shift - 1 >= 0)
      bestVolRatio = MathMax(bestVolRatio, CalcVolumeRatio(sym, tf, shift - 1, bars, MA_LEN));
   if(shift + 1 < bars && IsReversalCandle(sym, tf, shift))
      bestVolRatio = MathMax(bestVolRatio, CalcVolumeRatio(sym, tf, shift + 1, bars, MA_LEN));
   return bestVolRatio;
}

bool IsReversalCandle(string sym, ENUM_TIMEFRAMES tf, int shift)
{
   double open = iOpen(sym, tf, shift), close = iClose(sym, tf, shift);
   double high = iHigh(sym, tf, shift), low = iLow(sym, tf, shift);
   double body = MathAbs(close - open), range = high - low;
   if(range <= 0) return false;
   double upperWick = high - MathMax(open, close), lowerWick = MathMin(open, close) - low;
   if(body / range < 0.3) return true;
   if(upperWick > body * 2 && lowerWick < body * 0.5) return true;
   if(lowerWick > body * 2 && upperWick < body * 0.5) return true;
   if(close > open && upperWick < range * 0.1 && lowerWick < range * 0.1) return true;
   if(close < open && upperWick < range * 0.1 && lowerWick < range * 0.1) return true;
   if(shift + 1 < Bars(sym, tf))
   {
      double prevOpen = iOpen(sym, tf, shift + 1), prevClose = iClose(sym, tf, shift + 1);
      if((close > open) && (prevClose < prevOpen) && (open < prevClose) && (close > prevOpen)) return true;
      if((close < open) && (prevClose > prevOpen) && (open > prevClose) && (close < prevOpen)) return true;
   }
   return false;
}

double CalcVolumeRatio(string sym, ENUM_TIMEFRAMES tf, int shift, int bars, int maLen)
{
   if(shift + maLen > bars || maLen <= 0) return 0;
   double sum = 0;
   for(int i = shift; i < shift + maLen; i++)
      sum += (double)iTickVolume(sym, tf, i);
   double volMA = sum / maLen;
   if(volMA <= 0) return 0;
   return (double)iTickVolume(sym, tf, shift) / volMA;
}

bool IsMonotonicStructure(string sym, ENUM_TIMEFRAMES tf, int shiftNew, int shiftOld, bool isBearish)
{
   if(shiftNew >= shiftOld) return false;
   int reqBars = MathMax(1, RT_ConsecutiveBars);
   int streak = 0;
   if(isBearish)
   {
      double oldHigh = iHigh(sym, tf, shiftOld);
      for(int i = shiftOld - 1; i >= shiftNew; i--)
      {
         if(iHigh(sym, tf, i) > oldHigh) streak++;
         else streak = 0;
         if(streak >= reqBars) return true;
      }
      return false;
   }
   else
   {
      double oldLow = iLow(sym, tf, shiftOld);
      for(int i = shiftOld - 1; i >= shiftNew; i--)
      {
         if(iLow(sym, tf, i) < oldLow) streak++;
         else streak = 0;
         if(streak >= reqBars) return true;
      }
      return false;
   }
}

bool ShouldRetrack(int idx, double currentPrice, double lastTrackedPrice, string sym, ENUM_TIMEFRAMES tf, datetime currentBarTime, datetime lastTrackedBarTime)
{
   if(lastTrackedPrice <= 0) return true;
   if(currentBarTime != lastTrackedBarTime) return true;
   double atrValue = GetATRValue(idx, sym, tf, 14);
   if(atrValue <= 0)
   {
      double changePercent = MathAbs(currentPrice - lastTrackedPrice) / lastTrackedPrice * 100.0;
      return (changePercent >= 0.1);
   }
   return (MathAbs(currentPrice - lastTrackedPrice) >= atrValue * RT_RetrackATRMultiplier);
}

int GetSymbolTFIndex(string s, ENUM_TIMEFRAMES tf)
{
   for(int i = 0; i < ArraySize(arrSymTF); i++)
      if(arrSymTF[i].sym == s && arrSymTF[i].tf == tf) return i;
   return -1;
}

int InitSymTF(string sym, ENUM_TIMEFRAMES tf, string tfStr)
{
   int idx = ArraySize(arrSymTF);
   ArrayResize(arrSymTF, idx + 1);
   ZeroMemory(arrSymTF[idx]);
   arrSymTF[idx].sym = sym;
   arrSymTF[idx].tf = tf;
   arrSymTF[idx].tfStr = tfStr;
   arrSymTF[idx].rsiHandle = iRSI(sym, tf, 14, PRICE_CLOSE);
   arrSymTF[idx].atrHandle = iATR(sym, tf, 14);
   arrSymTF[idx].lastHighShift = -9999;
   arrSymTF[idx].lastLowShift = -9999;
   ArraySetAsSeries(arrSymTF[idx].rsiBuf, true);
   return idx;
}

//+------------------------------------------------------------------+
//| SIGNAL OUTPUT (giữ nguyên phần lớn)                              |
//+------------------------------------------------------------------+
void SendDivergenceNotify(string sym, string tfStr, string divType, string direction, string timeStr)
{
   if(!EnablePushNotify) return;
   string msg = StringFormat("[IND] %s %s %s %s Div | %s", sym, tfStr, direction, divType, timeStr);
   if(SendNotification(msg)) Print("Push sent: ", msg);
   else Print("Push FAILED! Error: ", GetLastError());
}

void WriteStrongSignalToGV(string sym, string tfStr, string type, double entryPrice, double slPrice, double highPrice, double lowPrice, bool isStrong, string divType, datetime signalTime, double score = 0)
{
   if(!EnableSignalOutput || !isStrong) return;
   if(!IsValidSLForDirection(type, entryPrice, slPrice)) return;
   datetime nowGmt7 = TimeGMT7();
   datetime sigGmt7 = (signalTime > 0) ? ServerTimeToGMT7(signalTime) : nowGmt7;

   string prefix = "DIVSIGNAL_";
   GlobalVariableSet(prefix + "TYPE", type == "SELL" ? -1 : 1);
   GlobalVariableSet(prefix + "ORDER_TYPE", 0);
   GlobalVariableSet(prefix + "ENTRY", entryPrice);
   GlobalVariableSet(prefix + "SL", slPrice);
   GlobalVariableSet(prefix + "HIGH", highPrice);
   GlobalVariableSet(prefix + "LOW", lowPrice);
   GlobalVariableSet(prefix + "TIME", (double)sigGmt7);
   GlobalVariableSet(prefix + "ACTIVE", 1);
   GlobalVariableSet(prefix + "TF", StringToEnum(tfStr));
   if(score > 0) GlobalVariableSet(prefix + "SCORE", score);

   int q = FileOpen("DIVSIGNAL_QUEUE.txt", FILE_READ | FILE_WRITE | FILE_TXT | FILE_COMMON | FILE_SHARE_READ | FILE_SHARE_WRITE);
   if(q != INVALID_HANDLE)
   {
      FileSeek(q, 0, SEEK_END);
      string queueLine = StringFormat("%s|%s|%s|%s|%d|%.8f|%.8f|%.2f|%d\r\n", sym, tfStr, type, divType, (int)sigGmt7, entryPrice, slPrice, score, (int)nowGmt7);
      FileWriteString(q, queueLine);
      FileClose(q);
   }
   int h = FileOpen("DIVSIGNAL_SYMBOL.txt", FILE_WRITE | FILE_TXT | FILE_COMMON);
   if(h != INVALID_HANDLE)
   {
      FileWriteString(h, sym + "|" + tfStr + "|" + type);
      FileClose(h);
   }
}

void WriteHistoricalDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2, double volRatio)
{
   if(!EnableSignalOutput) return;
   string prefix = "DIVDATA_" + sym + "_" + tfStr + "_";
   string type = isBearish ? "BEAR" : "BULL";
   int slot = -1, emptySlot = -1;
   datetime oldestTime = D'2099.01.01';
   for(int i = 0; i < 20; i++)
   {
      string key = prefix + "HIST_" + type + "_" + IntegerToString(i) + "_TIME";
      if(!GlobalVariableCheck(key))
      {
         if(emptySlot < 0) emptySlot = i;
      }
      else
      {
         datetime t = (datetime)GlobalVariableGet(key);
         if(t == t2) { emptySlot = i; break; }
         if(t < oldestTime) { oldestTime = t; slot = i; }
      }
   }
   if(emptySlot >= 0) slot = emptySlot;
   if(slot >= 0)
   {
      string base = prefix + "HIST_" + type + "_" + IntegerToString(slot);
      GlobalVariableSet(base + "_TIME", (double)t2);
      GlobalVariableSet(base + "_T1", (double)t1);
      GlobalVariableSet(base + "_RSI1", rsi1);
      GlobalVariableSet(base + "_PRICE1", price1);
      GlobalVariableSet(base + "_T2", (double)t2);
      GlobalVariableSet(base + "_RSI2", rsi2);
      GlobalVariableSet(base + "_PRICE2", price2);
      GlobalVariableSet(base + "_ISREG", isRegular ? 1 : 0);
      GlobalVariableSet(base + "_VOL", volRatio);
      GlobalVariableSet(base + "_ACTIVE", 1);
   }
}

void WriteRTDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2)
{
   if(!EnableSignalOutput) return;
   string prefix = "DIVDATA_" + sym + "_" + tfStr + "_";
   string type = isBearish ? "BEAR" : "BULL";
   GlobalVariableSet(prefix + type + "_T1", (double)t1);
   GlobalVariableSet(prefix + type + "_RSI1", rsi1);
   GlobalVariableSet(prefix + type + "_PRICE1", price1);
   GlobalVariableSet(prefix + type + "_T2", (double)t2);
   GlobalVariableSet(prefix + type + "_RSI2", rsi2);
   GlobalVariableSet(prefix + type + "_PRICE2", price2);
   GlobalVariableSet(prefix + type + "_ISREG", isRegular ? 1 : 0);
   GlobalVariableSet(prefix + type + "_ACTIVE", 1);
   GlobalVariableSet(prefix + type + "_TIME", (double)TimeGMT7());
}

void ClearInactiveRTDivergence(string sym, string tfStr, ENUM_TIMEFRAMES tf)
{
   string prefix = "DIVDATA_" + sym + "_" + tfStr + "_";
   datetime nowGmt7 = TimeGMT7();

   if(GlobalVariableCheck(prefix + "BEAR_ACTIVE") && GlobalVariableGet(prefix + "BEAR_ACTIVE") == 1)
   {
      bool shouldClear = false;
      if(GlobalVariableCheck(prefix + "BEAR_TIME"))
      {
         if(nowGmt7 - (datetime)GlobalVariableGet(prefix + "BEAR_TIME") > 10) shouldClear = true;
      }
      else shouldClear = true;
      if(!shouldClear && GlobalVariableCheck(prefix + "BEAR_T2"))
      {
         datetime t2 = (datetime)GlobalVariableGet(prefix + "BEAR_T2");
         double price2 = GlobalVariableGet(prefix + "BEAR_PRICE2");
         int curShift = iBarShift(sym, tf, TimeCurrent());
         int divShift = iBarShift(sym, tf, t2);
         if(divShift >= 0 && curShift >= 0)
            for(int i = divShift - 1; i >= curShift; i--)
               if(iHigh(sym, tf, i) > price2) { shouldClear = true; break; }
      }
      if(shouldClear) GlobalVariableSet(prefix + "BEAR_ACTIVE", 0);
   }

   if(GlobalVariableCheck(prefix + "BULL_ACTIVE") && GlobalVariableGet(prefix + "BULL_ACTIVE") == 1)
   {
      bool shouldClear = false;
      if(GlobalVariableCheck(prefix + "BULL_TIME"))
      {
         if(nowGmt7 - (datetime)GlobalVariableGet(prefix + "BULL_TIME") > 10) shouldClear = true;
      }
      else shouldClear = true;
      if(!shouldClear && GlobalVariableCheck(prefix + "BULL_T2"))
      {
         datetime t2 = (datetime)GlobalVariableGet(prefix + "BULL_T2");
         double price2 = GlobalVariableGet(prefix + "BULL_PRICE2");
         int curShift = iBarShift(sym, tf, TimeCurrent());
         int divShift = iBarShift(sym, tf, t2);
         if(divShift >= 0 && curShift >= 0)
            for(int i = divShift - 1; i >= curShift; i--)
               if(iLow(sym, tf, i) < price2) { shouldClear = true; break; }
      }
      if(shouldClear) GlobalVariableSet(prefix + "BULL_ACTIVE", 0);
   }
}

void ClearAllDivergenceData(string sym, string tfStr)
{
   string prefix = "DIVDATA_" + sym + "_" + tfStr + "_";
   GlobalVariableDel(prefix + "BEAR_ACTIVE");
   GlobalVariableDel(prefix + "BULL_ACTIVE");
   for(int i = 0; i < 20; i++)
   {
      GlobalVariableDel(prefix + "HIST_BEAR_" + IntegerToString(i) + "_TIME");
      GlobalVariableDel(prefix + "HIST_BEAR_" + IntegerToString(i) + "_ACTIVE");
      GlobalVariableDel(prefix + "HIST_BULL_" + IntegerToString(i) + "_TIME");
      GlobalVariableDel(prefix + "HIST_BULL_" + IntegerToString(i) + "_ACTIVE");
   }
}

void CleanupOldSignals()
{
   string prefix = "DIVSIGNAL_";
   if(GlobalVariableCheck(prefix + "TIME"))
   {
      if(TimeGMT7() - (datetime)GlobalVariableGet(prefix + "TIME") > SignalExpirySeconds)
      {
         GlobalVariableSet(prefix + "ACTIVE", 0);
         FileDelete("DIVSIGNAL_SYMBOL.txt", FILE_COMMON);
      }
   }
}

void PrintStrongSignalOnce(SSymbolTFData &data, string sym, string tfStr, string type, string divType, double entryPrice, double slPrice, datetime signalTime, string signalKey)
{
   if(signalKey == data.lastStrongSignalKey) return;
   datetime gmt7Time = ServerTimeToGMT7(signalTime);
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   if(digits <= 0) digits = 5;
   Print("STRONG SIGNAL SENT: ", sym, " ", tfStr, " ", type, " ", divType,
         " Entry=", DoubleToString(entryPrice, digits), " SL=", DoubleToString(slPrice, digits),
         " Time=", TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES));
   data.lastStrongSignalKey = signalKey;
   data.lastStrongSignalPrintTime = TimeGMT7();
}

void PrintRTSignalChange(int currentRTCount, string comment)
{
   datetime nowGmt7 = TimeGMT7();
   if(nowGmt7 - g_lastRTPrintTime >= RTPrintCooldownSeconds || currentRTCount != g_lastRTCount)
   {
      g_lastRTPrintTime = nowGmt7;
      g_lastRTCount = currentRTCount;
   }
}

void AddTodaySignal(string sym, string tfStr, string type, string divType, string signalType, datetime time1, datetime time2, double price1, double price2, double rsi1, double rsi2)
{
   for(int i = 0; i < g_todaySignalCount; i++)
      if(g_todaySignals[i].sym == sym && g_todaySignals[i].tfStr == tfStr && g_todaySignals[i].type == type &&
         g_todaySignals[i].signalType == signalType && g_todaySignals[i].time == time2) return;

   int idx = g_todaySignalCount;
   ArrayResize(g_todaySignals, idx + 1);
   g_todaySignals[idx].sym = sym;
   g_todaySignals[idx].tfStr = tfStr;
   g_todaySignals[idx].type = type;
   g_todaySignals[idx].divType = divType;
   g_todaySignals[idx].signalType = signalType;
   g_todaySignals[idx].time = time2;
   g_todaySignals[idx].time1 = (time1 > 0) ? time1 : time2;
   g_todaySignals[idx].time2 = (time2 > 0) ? time2 : time1;
   g_todaySignals[idx].price1 = price1;
   g_todaySignals[idx].price2 = price2;
   g_todaySignals[idx].rsi1 = rsi1;
   g_todaySignals[idx].rsi2 = rsi2;
   g_todaySignalCount++;
}

void PublishTodaySignals()
{
   int h = FileOpen("DIVTODAY_SIGNALS.txt", FILE_WRITE | FILE_TXT | FILE_COMMON | FILE_SHARE_READ);
   if(h == INVALID_HANDLE) return;
   datetime nowGMT7 = TimeGMT7();
   FileWriteString(h, "TIME|" + IntegerToString((int)nowGMT7) + "\r\n");
   for(int i = 0; i < g_todaySignalCount; i++)
   {
      string direction = (g_todaySignals[i].type == "BEAR") ? "SELL" : "BUY";
      string line = StringFormat("%s|%s|%s|%s|%s|%d|%.8f|%.8f|%.2f|%.2f|%d|%d\r\n",
         g_todaySignals[i].sym, g_todaySignals[i].tfStr, direction, g_todaySignals[i].divType,
         g_todaySignals[i].signalType, (int)g_todaySignals[i].time,
         g_todaySignals[i].price1, g_todaySignals[i].price2,
         g_todaySignals[i].rsi1, g_todaySignals[i].rsi2,
         (int)g_todaySignals[i].time1, (int)g_todaySignals[i].time2);
      FileWriteString(h, line);
   }
   FileClose(h);
}

void CleanupInvalidRTTodaySignals()
{
   for(int i = g_todaySignalCount - 1; i >= 0; i--)
   {
      if(g_todaySignals[i].signalType == "RT")
      {
         string prefix = "DIVDATA_" + g_todaySignals[i].sym + "_" + g_todaySignals[i].tfStr + "_";
         string type = g_todaySignals[i].type;
         if(!GlobalVariableCheck(prefix + type + "_ACTIVE") || GlobalVariableGet(prefix + type + "_ACTIVE") == 0)
         {
            if(i < g_todaySignalCount - 1) g_todaySignals[i] = g_todaySignals[g_todaySignalCount - 1];
            g_todaySignalCount--;
         }
      }
   }
}

void ClearOldTodaySignals()
{
   datetime gmt7Now = TimeGMT7();
   datetime todayStartGMT7 = gmt7Now - (gmt7Now % 86400);
   int validCount = 0;
   for(int i = 0; i < g_todaySignalCount; i++)
   {
      datetime signalGMT7 = ServerTimeToGMT7(g_todaySignals[i].time);
      if(signalGMT7 >= todayStartGMT7)
      {
         if(validCount != i) g_todaySignals[validCount] = g_todaySignals[i];
         validCount++;
      }
   }
   g_todaySignalCount = validCount;
}

string BuildTodaySignalsDisplay()
{
   CleanupInvalidRTTodaySignals();
   for(int i = 0; i < g_todaySignalCount - 1; i++)
      for(int j = i + 1; j < g_todaySignalCount; j++)
         if(ServerTimeToGMT7(g_todaySignals[i].time) < ServerTimeToGMT7(g_todaySignals[j].time))
         {
            STodaySignal tmp = g_todaySignals[i];
            g_todaySignals[i] = g_todaySignals[j];
            g_todaySignals[j] = tmp;
         }
   PublishTodaySignals();

   int regCount = 0;
   for(int i = 0; i < g_todaySignalCount; i++)
      if(g_todaySignals[i].divType == "Reg") regCount++;
   string display = "\nTODAY SIGNALS (Reg) - " + IntegerToString(regCount) + " signals\n";

   if(regCount > 0)
   {
      for(int i = 0; i < g_todaySignalCount; i++)
      {
         if(g_todaySignals[i].divType != "Reg") continue;
         string icon = (g_todaySignals[i].type == "BEAR") ? "[SELL]" : "[BUY]";
         string sigTag = (g_todaySignals[i].signalType == "RT") ? " [RT]" : "";
         datetime gmt7Time = ServerTimeToGMT7(g_todaySignals[i].time);
         string timeStr = TimeToString(gmt7Time, TIME_MINUTES);
         display += StringFormat("%s%s %s %s [%s] %s\n", icon, sigTag, g_todaySignals[i].sym, g_todaySignals[i].tfStr, g_todaySignals[i].divType, timeStr);
      }
   }
   else display += "No signals yet\n";
   return display;
}

//+------------------------------------------------------------------+
//| DISPLAY                                                          |
//+------------------------------------------------------------------+
string BuildConfigCommentLine()
{
   string tfs = "";
   if(EnableM15) tfs += "M15";
   if(EnableH1)  tfs += (tfs != "" ? "+H1" : "H1");
   if(tfs == "") tfs = "NONE";

   int startH = GetGvInt("GV_Dash_TradingStartHour", ScanStartHour);
   int endH   = GetGvInt("GV_Dash_TradingEndHour", ScanEndHour);
   string hrStr = IsTimeFilterEnabledEffective() ? StringFormat("%02d-%02dh GMT+7", startH, endH) : "24/7";
   string newsStr = IsNewsFilterEnabledEffective() ? (g_isNewsBlocked ? "News:BLOCK" : "News:OK") : "News:OFF";
   string rejStr = StringFormat("Rej:%s(W%.2f)", RejectOnCandleClose ? "Close" : "Live", RejectMinWickRatio);

   return StringFormat("// TF:%s | %s | %s | Vol>=%.1f | MinScore:%d | EA:%s",
                       tfs, hrStr, newsStr, VolumeAutoRatio, MinStrongScore,
                       PublishToDirectEA_GV ? "ON" : "OFF");
}

void Draw(string divergenceComment)
{
   SHudConfig hud = GetHudConfig();
   if(!hud.enabled) { ClearAll(); return; }

   for(int i = ObjectsTotal(0) - 1; i >= 0; i--)
   {
      string name = ObjectName(0, i);
      if(StringFind(name, P + "LINE_DECOR_") == 0 || StringFind(name, P + "FEATURES") == 0)
         ObjectDelete(0, name);
   }

   int rowH = 18;
   int y = hud.topMargin;

   if(hud.showHeader)
   {
      datetime gmt7Time = TimeGMT7();
      string timeStr = TimeToString(gmt7Time, TIME_MINUTES | TIME_SECONDS);
      string dotChar = g_heartbeatState ? "●" : "○";
      string speedStr = (g_lastScanDurationMs >= 1000) ?
         DoubleToString((double)g_lastScanDurationMs / 1000.0, 1) + "s" :
         IntegerToString((int)g_lastScanDurationMs) + "ms";

      string line1Status = StringFormat("%s %s | %s | %s", dotChar, speedStr, g_statusText, timeStr);
      UpdMsg("HEARTBEAT", line1Status, hud.startX, y, g_statusColor, hud.fontHeader, true);
      y += rowH + 2;
   }

   if(hud.showFeatures)
   {
      color cfgColor = g_isNewsBlocked ? clrOrangeRed : clrSilver;
      UpdMsg("CFG_COMMENT", BuildConfigCommentLine(), hud.startX, y, cfgColor, 9, false);
      y += rowH + 4;
   }

   if(divergenceComment != "" && StringFind(divergenceComment, "CRASHED") < 0)
   {
      string divLines[];
      int divCount = StringSplit(divergenceComment, '\n', divLines);
      bool inHistorical = false, inToday = false;
      int validLineCount = 0;

      for(int i = 0; i < divCount; i++)
      {
         if(divLines[i] == "") continue;
         if(StringFind(divLines[i], "-RT]") < 0 && (StringFind(divLines[i], "[M15]") >= 0 || StringFind(divLines[i], "[H1]") >= 0))
         { inHistorical = true; inToday = false; y += 3; }
         if(StringFind(divLines[i], "TODAY") >= 0)
         { inHistorical = false; inToday = true; y += 3; }

         if(inToday && !hud.showToday) continue;
         if(inHistorical && !hud.showHist) continue;
         if(!inToday && !inHistorical && !hud.showRT) continue;

         color c = clrLightBlue;
         int fontSize = hud.fontRT;

         if(inToday)
         {
            fontSize = hud.fontToday;
            if(StringFind(divLines[i], "[SELL]") >= 0) c = clrLightCoral;
            else if(StringFind(divLines[i], "[BUY]") >= 0) c = clrMediumAquamarine;
            else if(StringFind(divLines[i], "TODAY") >= 0) c = clrOrange;
            else c = clrDarkGray;
         }
         else if(inHistorical)
         {
            fontSize = hud.fontHist;
            if(StringFind(divLines[i], "Bear") >= 0) c = clrPaleVioletRed;
            else if(StringFind(divLines[i], "Bull") >= 0) c = clrDarkSeaGreen;
            else c = clrGold;
         }
         else
         {
            fontSize = hud.fontRT;
            if(StringFind(divLines[i], "SELL") >= 0) c = clrDeepPink;
            else if(StringFind(divLines[i], "BUY") >= 0) c = clrMediumSpringGreen;
            else if(StringFind(divLines[i], "---") >= 0) c = clrCadetBlue;
         }

         UpdMsg("DIV_" + IntegerToString(validLineCount), divLines[i], hud.startX, y, c, fontSize);
         y += (inToday || inHistorical) ? rowH - 4 : rowH;
         validLineCount++;
      }
      Cleanup(validLineCount);
   }
   else Cleanup(0);
}

void UpdMsg(string n, string t, int x, int y, color c, int fontSize = 11, bool isBold = false)
{
   string o = P + n;
   if(ObjectFind(0, o) < 0) ObjectCreate(0, o, OBJ_LABEL, 0, 0, 0);
   ObjectSetString(0, o, OBJPROP_FONT, "Consolas");
   ObjectSetInteger(0, o, OBJPROP_FONTSIZE, fontSize);
   ObjectSetInteger(0, o, OBJPROP_CORNER, CORNER_LEFT_UPPER);
   ObjectSetInteger(0, o, OBJPROP_COLOR, c);
   ObjectSetInteger(0, o, OBJPROP_XDISTANCE, x);
   ObjectSetInteger(0, o, OBJPROP_YDISTANCE, y);
   ObjectSetString(0, o, OBJPROP_TEXT, t);
   ObjectSetInteger(0, o, OBJPROP_ANCHOR, ANCHOR_LEFT_UPPER);
   ObjectSetInteger(0, o, OBJPROP_SELECTABLE, false);
}

void Cleanup(int validLineCount)
{
   for(int i = ObjectsTotal(0) - 1; i >= 0; i--)
   {
      string name = ObjectName(0, i);
      if(StringFind(name, P) != 0) continue;
      if(StringFind(name, P + "HEARTBEAT") == 0) continue;
      if(StringFind(name, P + "CFG_COMMENT") == 0) continue;
      if(StringFind(name, P + "DIV_") == 0)
      {
         int idx_obj = (int)StringToInteger(StringSubstr(name, StringLen(P + "DIV_")));
         if(idx_obj >= validLineCount) ObjectDelete(0, name);
      }
      else ObjectDelete(0, name);
   }
}

void ClearAll()
{
   for(int i = ObjectsTotal(0) - 1; i >= 0; i--)
   {
      string n = ObjectName(0, i);
      if(StringFind(n, P) == 0) ObjectDelete(0, n);
   }
}

//+------------------------------------------------------------------+
//| INIT / TIMER / DEINIT                                            |
//+------------------------------------------------------------------+
int OnInit()
{
   datetime nowGmt7 = TimeGMT7();
   if(nowGmt7 > expiry)
   {
      MessageBox("Expired!", "EXPIRED", MB_OK | MB_ICONSTOP);
      return INIT_FAILED;
   }

   EventSetTimer(1);
   SyncBrokerGMTOffset(true);
   UpdateTodayBounds();
   g_lastUpdateTime = nowGmt7;
   g_heartbeatCounter = 0;
   g_lastScanDurationMs = 0;
   g_firstScanDone = false;
   InitSessionHours();
   g_trendBlockKeys = "";
   g_lastScanTick = 0;
   g_latestPanel = "";
   g_closedMarkets = 0;
   g_initTime = TimeCurrent();
   g_statusText = "KHỞI TẠO...";
   g_statusColor = clrDimGray;
   g_lastScanM15 = g_lastScanH1 = 0;
   g_lastRTPrintTime = g_lastRTCount = 0;
   g_isNewsBlocked = false;
   g_lastNewsCheckTime = 0;
   ArrayResize(g_todaySignals, 0);
   g_todaySignalCount = 0;
   CleanupOldSignals();

   Print("═══════════════════════════════════════════");
   Print("RSI Divergence Realtime PRO v2.00");
   Print("   Score System + Improved RT Extreme");
   Print("   MinStrongScore = ", MinStrongScore);
   Print("═══════════════════════════════════════════");

   g_statusText = "RUNNING";
   g_statusColor = clrTeal;
   return INIT_SUCCEEDED;
}

void PublishScanSymbols(string symbols)
{
   int h = FileOpen("DIVSCAN_SYMBOLS.txt", FILE_WRITE | FILE_TXT | FILE_COMMON | FILE_SHARE_READ);
   if(h == INVALID_HANDLE) return;
   FileWriteString(h, IntegerToString((int)TimeGMT7()) + "#" + symbols);
   FileClose(h);
}

void OnTimer()
{
   datetime nowGmt7 = TimeGMT7();
   GlobalVariableSet("HB_RSI_Indicator", (double)nowGmt7);
   g_lastUpdateTime = nowGmt7;
   g_heartbeatCounter++;
   if(g_heartbeatCounter % 2 == 0) g_heartbeatState = !g_heartbeatState;

   SyncBrokerGMTOffset(false);
   ClearOldTodaySignals();
   UpdateTodayBounds();

   if(IsNewsFilterEnabledEffective() && nowGmt7 - g_lastNewsCheckTime >= NewsCheckIntervalSeconds)
   {
      g_isNewsBlocked = !IsNewsSafe();
      g_lastNewsCheckTime = nowGmt7;
   }
   else if(!IsNewsFilterEnabledEffective()) g_isNewsBlocked = false;

   if(g_isNewsBlocked)
   {
      PublishScanSymbols("");
      g_statusColor = clrOrangeRed;
      g_statusText = "NEWS BLOCKED";
      Draw("NEWS BLOCKED");
      return;
   }

   bool isScanTime = IsInScanTime();
   bool has_crash = false;

   if(g_firstScanDone)
   {
      if(ArraySize(arrSymTF) == 0) has_crash = true;
      else
      {
         bool allInvalid = true;
         for(int i = 0; i < ArraySize(arrSymTF); i++)
            if(arrSymTF[i].rsiHandle != INVALID_HANDLE) { allInvalid = false; break; }
         if(allInvalid) has_crash = true;
         if(!has_crash && !TerminalInfoInteger(TERMINAL_CONNECTED)) has_crash = true;
      }
   }

   if(has_crash)
   {
      PublishScanSymbols("");
      g_statusColor = clrRed;
      g_statusText = "CRASHED!";
      Draw("CRASHED");
      return;
   }

   if(!isScanTime)
   {
      PublishScanSymbols("");
      g_statusColor = clrGray;
      g_statusText = "STANDBY";
      Draw("STANDBY");
      return;
   }

   g_statusColor = clrAquamarine;
   g_statusText = g_closedMarkets > 0 ? "RUNNING (dong cua: " + IntegerToString(g_closedMarkets) + " ma)" : "RUNNING";
   CleanupOldSignals();

   uint tickNow = GetTickCount();
   if(g_lastScanTick != 0 && tickNow - g_lastScanTick < 2000)
   {
      string td = BuildTodaySignalsDisplay();
      Draw((g_latestPanel == "" ? "Scanning..." : g_latestPanel) + td);
      return;
   }
   g_lastScanTick = tickNow;

   uint scanStartMs = GetTickCount();
   SRTLine rtLines[];
   int rtCount = 0;
   string histLines[];
   datetime histTimes[];
   int histCount = 0;

   string scannedSymbols = "";
   int closedCount = 0;
   int totalSymbols = SymbolsTotal(true);
   for(int s = 0; s < totalSymbols; s++)
   {
      string sym = SymbolName(s, true);
      if(IsSymbolExcluded(sym)) continue;
      bool marketOpen = IsMarketOpen(sym);
      if(!marketOpen) closedCount++;

      if(EnableM15)
      {
         int idx = GetSymbolTFIndex(sym, PERIOD_M15);
         if(idx == -1) idx = InitSymTF(sym, PERIOD_M15, "M15");
         if(marketOpen) ProcessSymbolTF(idx, rtLines, rtCount, histLines, histTimes, histCount);
         ClearInactiveRTDivergence(sym, "M15", PERIOD_M15);
         if(scannedSymbols != "") scannedSymbols += ";";
         scannedSymbols += sym + "|M15";
      }

      if(EnableH1)
      {
         int idx = GetSymbolTFIndex(sym, PERIOD_H1);
         if(idx == -1) idx = InitSymTF(sym, PERIOD_H1, "H1");
         if(marketOpen) ProcessSymbolTF(idx, rtLines, rtCount, histLines, histTimes, histCount);
         ClearInactiveRTDivergence(sym, "H1", PERIOD_H1);
         if(scannedSymbols != "") scannedSymbols += ";";
         scannedSymbols += sym + "|H1";
      }
   }
   PublishScanSymbols(scannedSymbols);
   g_lastScanDurationMs = GetTickCount() - scanStartMs;

   string dc = "";
   static string slr = "";

   if(rtCount > 0)
   {
      // Sắp xếp theo score giảm dần, sau đó theo thời gian
      for(int i = 0; i < rtCount - 1; i++)
         for(int j = i + 1; j < rtCount; j++)
            if(rtLines[i].score < rtLines[j].score || (rtLines[i].score == rtLines[j].score && rtLines[i].time > rtLines[j].time))
            {
               SRTLine t = rtLines[i];
               rtLines[i] = rtLines[j];
               rtLines[j] = t;
            }

      string gc = "--- RT SIGNALS (Score) ---\n\n";
      int shownRT = 0;
      for(int i = 0; i < rtCount; i++)
      {
         if(rtLines[i].isToday && StringFind(rtLines[i].text, "[Reg]") >= 0)
         {
            gc += rtLines[i].text + "\n";
            shownRT++;
         }
      }
      if(shownRT == 0) gc = "Scanning...";
      g_latestRTSignal = gc;
      dc = gc;
      if(gc != slr)
      {
         PrintRTSignalChange(rtCount, gc);
         slr = gc;
      }
   }
   else
   {
      g_latestRTSignal = "";
      dc = "Scanning...";
      slr = "";
      g_lastRTCount = 0;
   }

   if(histCount > 0)
   {
      for(int i = 0; i < histCount - 1; i++)
         for(int j = i + 1; j < histCount; j++)
            if(histTimes[i] < histTimes[j])
            {
               datetime t = histTimes[i]; histTimes[i] = histTimes[j]; histTimes[j] = t;
               string tl = histLines[i]; histLines[i] = histLines[j]; histLines[j] = tl;
            }
      for(int i = 0; i < histCount; i++) dc += "\n" + histLines[i];
   }

   g_closedMarkets = closedCount;
   if(closedCount > 0) g_statusText = "RUNNING (dong cua: " + IntegerToString(closedCount) + " ma)";
   g_latestPanel = dc;
   string td = BuildTodaySignalsDisplay();
   dc += td;
   Draw(dc);
   g_firstScanDone = true;
}

void OnDeinit(const int reason)
{
   EventKillTimer();
   ClearAll();
   ENUM_TIMEFRAMES tfs[]; string tfStrs[];
   GetEnabledTimeframes(tfs, tfStrs);
   for(int i = 0; i < ArraySize(arrSymTF); i++)
      ClearAllDivergenceData(arrSymTF[i].sym, arrSymTF[i].tfStr);
   for(int s = 0; s < SymbolsTotal(true); s++)
   {
      string sym = SymbolName(s, true);
      for(int t = 0; t < ArraySize(tfs); t++)
         ClearAllDivergenceData(sym, tfStrs[t]);
   }
   for(int i = 0; i < ArraySize(arrSymTF); i++)
   {
      if(arrSymTF[i].rsiHandle != INVALID_HANDLE) IndicatorRelease(arrSymTF[i].rsiHandle);
      if(arrSymTF[i].atrHandle != INVALID_HANDLE) IndicatorRelease(arrSymTF[i].atrHandle);
   }
   CleanupOldSignals();
}

//+------------------------------------------------------------------+
//| PROCESS SYMBOL TF - PHẦN QUAN TRỌNG NHẤT ĐÃ NÂNG CẤP             |
//+------------------------------------------------------------------+
void ProcessSymbolTF(int idx, SRTLine &rtLines[], int &rtCount, string &histLines[], datetime &histTimes[], int &histCount)
{
   string sym = arrSymTF[idx].sym;
   ENUM_TIMEFRAMES tf = arrSymTF[idx].tf;
   string tfStr = arrSymTF[idx].tfStr;
   int rsiHandle = arrSymTF[idx].rsiHandle;
   if(rsiHandle == INVALID_HANDLE) return;

   int readCount = MS_BARS_DEFAULT + 50;
   if(CopyBuffer(rsiHandle, 0, 0, readCount, arrSymTF[idx].rsiBuf) < readCount) return;

   // --- Historical (giữ nguyên logic) ---
   SPivot highs[], lows[];
   int highCount = CollectPivots(sym, tf, arrSymTF[idx].rsiBuf, true, highs);
   int lowCount  = CollectPivots(sym, tf, arrSymTF[idx].rsiBuf, false, lows);

   double bestBearH1 = 0, bestBearH2 = 0, bestBearR1 = 0, bestBearR2 = 0;
   datetime bestBearT1 = 0, bestBearT2 = 0;
   bool bestBearIsReg = false;
   double bestBearVol = 0;

   double bestBullP1 = 0, bestBullP2 = 0, bestBullR1 = 0, bestBullR2 = 0;
   datetime bestBullT1 = 0, bestBullT2 = 0;
   bool bestBullIsReg = false;
   double bestBullVol = 0;

   bool isReg = false;
   double vol = 0;
   for(int k = highCount - 1; k >= 1; k--)
   {
      if(!IsHistPairDivergence(sym, tf, highs, k, true, isReg, vol)) continue;
      bestBearH1 = highs[k - 1].price; bestBearH2 = highs[k].price;
      bestBearR1 = highs[k - 1].rsi;   bestBearR2 = highs[k].rsi;
      bestBearT1 = highs[k - 1].time;  bestBearT2 = highs[k].time;
      bestBearIsReg = isReg;
      bestBearVol = vol;
      break;
   }

   for(int k = lowCount - 1; k >= 1; k--)
   {
      if(!IsHistPairDivergence(sym, tf, lows, k, false, isReg, vol)) continue;
      bestBullP1 = lows[k - 1].price; bestBullP2 = lows[k].price;
      bestBullR1 = lows[k - 1].rsi;   bestBullR2 = lows[k].rsi;
      bestBullT1 = lows[k - 1].time;  bestBullT2 = lows[k].time;
      bestBullIsReg = isReg;
      bestBullVol = vol;
      break;
   }

   datetime gmt7Now = TimeGMT7();
   datetime todayStartGMT7 = gmt7Now - (gmt7Now % 86400);

   if(bestBearT2 > 0)
   {
      datetime gmt7Time = ServerTimeToGMT7(bestBearT2);
      string timeStr = TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES);
      string divShort = bestBearIsReg ? "Reg" : "Hid";
      arrSymTF[idx].histBearDisplay = "Bear [" + divShort + "] (" + timeStr + ")";
      arrSymTF[idx].histBearTime = bestBearT2;
      WriteHistoricalDivergence(sym, tfStr, true, bestBearIsReg, bestBearT1, bestBearR1, bestBearH1, bestBearT2, bestBearR2, bestBearH2, bestBearVol);
      if(gmt7Time >= todayStartGMT7)
         AddTodaySignal(sym, tfStr, "BEAR", divShort, "HIST", bestBearT1, bestBearT2, bestBearH1, bestBearH2, bestBearR1, bestBearR2);
   }

   if(bestBullT2 > 0)
   {
      datetime gmt7Time = ServerTimeToGMT7(bestBullT2);
      string timeStr = TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES);
      string divShort = bestBullIsReg ? "Reg" : "Hid";
      arrSymTF[idx].histBullDisplay = "Bull [" + divShort + "] (" + timeStr + ")";
      arrSymTF[idx].histBullTime = bestBullT2;
      WriteHistoricalDivergence(sym, tfStr, false, bestBullIsReg, bestBullT1, bestBullR1, bestBullP1, bestBullT2, bestBullR2, bestBullP2, bestBullVol);
      if(gmt7Time >= todayStartGMT7)
         AddTodaySignal(sym, tfStr, "BULL", divShort, "HIST", bestBullT1, bestBullT2, bestBullP1, bestBullP2, bestBullR1, bestBullR2);
   }

   // Historical board
   for(int side = 0; side < 2; side++)
   {
      bool isBear = (side == 0);
      int total = isBear ? highCount : lowCount;
      for(int k = total - 1; k >= 1; k--)
      {
         datetime pivotTime = isBear ? highs[k].time : lows[k].time;
         datetime pvGmt7 = ServerTimeToGMT7(pivotTime);
         if(pvGmt7 < todayStartGMT7) break;
         bool found = isBear ? IsHistPairDivergence(sym, tf, highs, k, true, isReg, vol)
                             : IsHistPairDivergence(sym, tf, lows, k, false, isReg, vol);
         if(!found || !isReg) continue;

         ArrayResize(histLines, histCount + 1);
         ArrayResize(histTimes, histCount + 1);
         histLines[histCount] = "[" + tfStr + "] " + sym + ": " + (isBear ? "Bear" : "Bull") + " [Reg] (" +
                                TimeToString(pvGmt7, TIME_DATE | TIME_MINUTES) + ")";
         histTimes[histCount] = pivotTime;
         histCount++;
         break;
      }
   }

   // ====================== REALTIME (ĐÃ NÂNG CẤP) ======================
   SPivot refPv;
   datetime currentBarTimeForTrack = iTime(sym, tf, 0);
   double lastSwingHigh = highCount > 0 ? highs[highCount - 1].price : 0;
   double spreadVal = GetCurrentSpreadPrice(sym);
   double curRSI = GetRSI(arrSymTF[idx].rsiBuf, 0);
   int startRT = MathMax(0, MS_SwingBars - 1);

   // --- BEARISH REGULAR ---
   if(highCount > 0 && curRSI >= RTSellMinCurrentRSI)
   {
      // Chọn extreme thông minh hơn: ưu tiên nến có wick trên rõ + volume
      double rtMaxHigh = -DBL_MAX, rsiAtMaxHigh = 0;
      datetime timeAtMaxHigh = 0;
      int rtMaxHighShift = -1;
      double bestExtScore = -1;

      for(int i = startRT; i >= 0; i--)
      {
         double curH = iHigh(sym, tf, i);
         double curL = iLow(sym, tf, i);
         double curO = iOpen(sym, tf, i);
         double curC = iClose(sym, tf, i);
         double range = curH - curL;
         if(range <= 0) continue;

         double upperWick = curH - MathMax(curO, curC);
         double wickRatio = upperWick / range;
         double volR = GetVolumeRatioAtShift(sym, i, tf);
         double extScore = curH * 0.0001 + wickRatio * 2.0 + (volR >= 1.1 ? 0.5 : 0);

         if(curH > rtMaxHigh || (MathAbs(curH - rtMaxHigh) < GetATRValue(idx, sym, tf, 14) * 0.05 && extScore > bestExtScore))
         {
            rtMaxHigh = curH;
            rsiAtMaxHigh = GetRSI(arrSymTF[idx].rsiBuf, i);
            timeAtMaxHigh = iTime(sym, tf, i);
            rtMaxHighShift = i;
            bestExtScore = extScore;
         }
      }

      if(rtMaxHighShift >= 0 &&
         FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, true, true, rtMaxHighShift, rtMaxHigh, rsiAtMaxHigh, highs, RT_RequireMonotonicMove, refPv) &&
         IsRTQualified(idx, sym, tf, true, true, rtMaxHighShift, rtMaxHigh, timeAtMaxHigh, arrSymTF[idx].firedBearReg, refPv.price, refPv.time))
      {
         double peakVolRatio = GetVolumeRatioAtShift(sym, rtMaxHighShift, tf);
         if(peakVolRatio >= VolumeAutoRatio)
         {
            double rejectScore = 0;
            bool rejected = IsRejection(idx, sym, tf, true, true, refPv.price, rtMaxHighShift, refPv.time, rejectScore);
            int trendBonus = 0;
            IsTrendAllowed(sym, tf, true, timeAtMaxHigh, refPv.time, trendBonus);

            double rsiDiff = refPv.rsi - rsiAtMaxHigh;
            int distanceBars = refPv.shift - rtMaxHighShift;
            int score = CalculateRTScore(true, true, rsiDiff, peakVolRatio, rejectScore, trendBonus, distanceBars, curRSI);

            if(score >= MinDisplayScore)
            {
               datetime gmt7Time = ServerTimeToGMT7(timeAtMaxHigh);
               string timeStr = TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES);
               double currentPrice = SymbolInfoDouble(sym, SYMBOL_BID);
               bool isStrong = rejected && score >= MinStrongScore && arrSymTF[idx].firedBearReg != timeAtMaxHigh;
               if(isStrong) arrSymTF[idx].firedBearReg = timeAtMaxHigh;

               double slSellReg = rtMaxHigh + spreadVal;
               string strengthTag = isStrong ? " [STRONG " + IntegerToString(score) + "]" : " [WEAK " + IntegerToString(score) + "]";

               ArrayResize(rtLines, rtCount + 1);
               rtLines[rtCount].text = "[SELL-RT] [" + tfStr + "] " + sym + " [Reg] (" + timeStr + ")" + strengthTag;
               rtLines[rtCount].time = timeAtMaxHigh;
               rtLines[rtCount].isToday = (gmt7Time >= todayStartGMT7);
               rtLines[rtCount].score = score;
               rtCount++;

               WriteRTDivergence(sym, tfStr, true, true, refPv.time, refPv.rsi, refPv.price, timeAtMaxHigh, rsiAtMaxHigh, rtMaxHigh);
               if(gmt7Time >= todayStartGMT7)
                  AddTodaySignal(sym, tfStr, "BEAR", "Reg", "RT", refPv.time, timeAtMaxHigh, refPv.price, rtMaxHigh, refPv.rsi, rsiAtMaxHigh);

               if(timeAtMaxHigh >= g_initTime && IsNewsSafe())
               {
                  string sigKey = sym + "|" + tfStr + "|SELL|Reg|" + IntegerToString(timeAtMaxHigh);
                  EmitRealtimeSignal(idx, sym, tf, tfStr, "SELL", "REG", isStrong, currentPrice, slSellReg, 0.0,
                                     refPv.price, rtMaxHigh, peakVolRatio, currentBarTimeForTrack, sigKey, score);
               }

               if(isStrong && timeAtMaxHigh >= g_initTime && IsNewsSafe() && IsInTradeTime(timeAtMaxHigh) &&
                  IsValidSLForDirection("SELL", currentPrice, slSellReg))
               {
                  WriteStrongSignalToGV(sym, tfStr, "SELL", currentPrice, slSellReg, slSellReg, refPv.price, true, "REG", currentBarTimeForTrack, score);
                  string sigKey = sym + "|" + tfStr + "|SELL|Reg|" + IntegerToString(timeAtMaxHigh);
                  PrintStrongSignalOnce(arrSymTF[idx], sym, tfStr, "SELL", "Reg", currentPrice, slSellReg, timeAtMaxHigh, sigKey);
               }
            }
         }
      }
   }

   // --- BULLISH REGULAR ---
   if(lowCount > 0 && curRSI <= RTBuyMaxCurrentRSI)
   {
      double rtMinLow = DBL_MAX, rsiAtMinLow = 0;
      datetime timeAtMinLow = 0;
      int rtMinLowShift = -1;
      double bestExtScore = -1;

      for(int i = startRT; i >= 0; i--)
      {
         double curL = iLow(sym, tf, i);
         double curH = iHigh(sym, tf, i);
         double curO = iOpen(sym, tf, i);
         double curC = iClose(sym, tf, i);
         double range = curH - curL;
         if(range <= 0) continue;

         double lowerWick = MathMin(curO, curC) - curL;
         double wickRatio = lowerWick / range;
         double volR = GetVolumeRatioAtShift(sym, i, tf);
         double extScore = (100000.0 - curL) * 0.0001 + wickRatio * 2.0 + (volR >= 1.1 ? 0.5 : 0);

         if(curL < rtMinLow || (MathAbs(curL - rtMinLow) < GetATRValue(idx, sym, tf, 14) * 0.05 && extScore > bestExtScore))
         {
            rtMinLow = curL;
            rsiAtMinLow = GetRSI(arrSymTF[idx].rsiBuf, i);
            timeAtMinLow = iTime(sym, tf, i);
            rtMinLowShift = i;
            bestExtScore = extScore;
         }
      }

      if(rtMinLowShift >= 0 &&
         FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, false, true, rtMinLowShift, rtMinLow, rsiAtMinLow, lows, RT_RequireMonotonicMove, refPv) &&
         IsRTQualified(idx, sym, tf, false, true, rtMinLowShift, rtMinLow, timeAtMinLow, arrSymTF[idx].firedBullReg, refPv.price, refPv.time))
      {
         double troughVolRatio = GetVolumeRatioAtShift(sym, rtMinLowShift, tf);
         if(troughVolRatio >= VolumeAutoRatio)
         {
            double rejectScore = 0;
            bool rejected = IsRejection(idx, sym, tf, false, true, refPv.price, rtMinLowShift, refPv.time, rejectScore);
            int trendBonus = 0;
            IsTrendAllowed(sym, tf, false, timeAtMinLow, refPv.time, trendBonus);

            double rsiDiff = rsiAtMinLow - refPv.rsi;
            int distanceBars = refPv.shift - rtMinLowShift;
            int score = CalculateRTScore(false, true, rsiDiff, troughVolRatio, rejectScore, trendBonus, distanceBars, curRSI);

            if(score >= MinDisplayScore)
            {
               datetime gmt7Time = ServerTimeToGMT7(timeAtMinLow);
               string timeStr = TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES);
               double currentPrice = SymbolInfoDouble(sym, SYMBOL_ASK);
               bool isStrong = rejected && score >= MinStrongScore && arrSymTF[idx].firedBullReg != timeAtMinLow;
               if(isStrong) arrSymTF[idx].firedBullReg = timeAtMinLow;

               string strengthTag = isStrong ? " [STRONG " + IntegerToString(score) + "]" : " [WEAK " + IntegerToString(score) + "]";

               ArrayResize(rtLines, rtCount + 1);
               rtLines[rtCount].text = "[BUY-RT] [" + tfStr + "] " + sym + " [Reg] (" + timeStr + ")" + strengthTag;
               rtLines[rtCount].time = timeAtMinLow;
               rtLines[rtCount].isToday = (gmt7Time >= todayStartGMT7);
               rtLines[rtCount].score = score;
               rtCount++;

               WriteRTDivergence(sym, tfStr, false, true, refPv.time, refPv.rsi, refPv.price, timeAtMinLow, rsiAtMinLow, rtMinLow);
               if(gmt7Time >= todayStartGMT7)
                  AddTodaySignal(sym, tfStr, "BULL", "Reg", "RT", refPv.time, timeAtMinLow, refPv.price, rtMinLow, refPv.rsi, rsiAtMinLow);

               if(timeAtMinLow >= g_initTime && IsNewsSafe())
               {
                  string sigKey = sym + "|" + tfStr + "|BUY|Reg|" + IntegerToString(timeAtMinLow);
                  EmitRealtimeSignal(idx, sym, tf, tfStr, "BUY", "REG", isStrong, currentPrice, rtMinLow, 0.0,
                                     refPv.price, rtMinLow, troughVolRatio, currentBarTimeForTrack, sigKey, score);
               }

               if(isStrong && timeAtMinLow >= g_initTime && IsNewsSafe() && IsInTradeTime(timeAtMinLow) &&
                  IsValidSLForDirection("BUY", currentPrice, rtMinLow))
               {
                  WriteStrongSignalToGV(sym, tfStr, "BUY", currentPrice, rtMinLow, lastSwingHigh, rtMinLow, true, "REG", currentBarTimeForTrack, score);
                  string sigKey = sym + "|" + tfStr + "|BUY|Reg|" + IntegerToString(timeAtMinLow);
                  PrintStrongSignalOnce(arrSymTF[idx], sym, tfStr, "BUY", "Reg", currentPrice, rtMinLow, timeAtMinLow, sigKey);
               }
            }
         }
      }
   }
}

//+------------------------------------------------------------------+
//| ONCALCULATE                                                      |
//+------------------------------------------------------------------+
int OnCalculate(const int rates_total, const int prev_calculated, const datetime &time[],
                const double &open[], const double &high[], const double &low[], const double &close[],
                const long &tick_volume[], const long &volume[], const int &spread[])
{
   return rates_total;
}
//+------------------------------------------------------------------+

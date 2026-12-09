//+------------------------------------------------------------------+
//|                   RSI_Divergence_Realtime_Pro.mq5                |
//|   Pro Edition + Dedicated Hidden Rules + Strict Scoring          |
//|   Version 2.19  |  Dung voi TRADE_V9_PAPER (v3.29)                |
//|   Ban SIET NGUONG: RSI/Reject/Volume/Score chat hon, bat Trend    |
//+------------------------------------------------------------------+
#property copyright "Copyright 2026"
#property link      "https://www.mql5.com"
#property version   "2.21"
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
input bool PublishH1Candles = true;   // Chi de web tai nen H1, KHONG quet tin hieu H1

input bool EnableTimeFilter = true;
input int  ScanStartHour = 7;
input int  ScanEndHour = 23;

input bool EnableNewsFilter = true;
input string GV_NewsBlockedName = "GV_NewsFilter_Blocked";
input int NewsCheckIntervalSeconds = 30;
input bool EnablePushNotify = true;
input int NotifyCooldownMinutes = 5;
input double VolumeAutoRatio = 1.5;
input int MS_SwingBars = 3;
input bool RT_RequireMonotonicMove = true;
input int RT_ConsecutiveBars = 1;
input bool EnableSignalOutput = true;
input int SignalExpirySeconds = 300;
input string ExcludeSymbols = "";
input int    MaxQuoteAgeSeconds    = 600;

input group "=== Khoang cach & vung RSI cua phan ky ==="
input int    MinDivBars            = 5;
input int    MaxDivBars            = 30;     // Khoang cach toi da 2 dinh/day phan ky (nen) - gan hon thi tin cay hon
input double RSIResetFloor         = 40.0;   // SELL: RSI giua 2 dinh khong duoc roi duoi muc nay (BUY: khong vuot 100-muc nay). 0 = tat
input double MinRSIDiff            = 5.0;
input double SellMinRSI            = 68.0;
input double BuyMaxRSI             = 32.0;
input double RTSellMinCurrentRSI   = 60.0; // Nguong RSI tai cuc dai RSI realtime (giu ten de tuong thich set)
input double RTBuyMaxCurrentRSI    = 40.0; // Nguong RSI tai cuc tieu RSI realtime (giu ten de tuong thich set)
input bool   RT_EnableHidden       = false;

input group "=== Quy tac rieng cho Hidden Divergence (RT) ==="
input double HiddenSellMinCurrentRSI = 35.0; // Nguong tai cuc dai RSI Hidden
input double HiddenBuyMaxCurrentRSI  = 65.0; // Nguong tai cuc tieu RSI Hidden
input int    HiddenMinScore          = 65;
input bool   HiddenRequireCandleClose = true;

input group "=== Loc chat luong tin hieu ==="
input int    SweepLookbackBars     = 20;
input int    SignalCooldownBars    = 8;
input bool   ShowOnlyStrongRT      = true;
input int    MinStrongScore        = 75;
input int    MinDisplayScore       = 55;

enum ENUM_RT_ENTRY_MODE
{
   RT_WAIT_CLOSE = 0,   // Doi dong nen xac nhan (an toan, it nhieu)
   RT_EARLY      = 1,   // Bat som: xet ca nen dang chay, quet moi 2 giay (nhay hon, nhieu tin hieu gia hon)
   RT_CUSTOM     = 2    // Tu chinh bang cac input ben duoi
};

input group "=== Che do bat tin hieu RT (v2.21) ==="
input ENUM_RT_ENTRY_MODE RT_EntryMode = RT_WAIT_CLOSE;   // WAIT_CLOSE/EARLY bo qua 4 input chi tiet; CUSTOM dung chung

input group "=== Cham diem Realtime (v2.20) ==="
input bool   Score_UseExtremeRSI   = true;   // true: vung RSI tinh tai CUC TRI (on dinh). false: dung RSI nen dang chay nhu v2.19
input double ScoreDecayWarn        = 12.0;   // RSI da roi >= muc nay tu cuc tri => tru 5 diem (vao tre)
input double ScoreDecayMax         = 20.0;   // RSI da roi >= muc nay tu cuc tri => tru 10 diem
input bool   Score_ConfirmOnClose  = true;   // Chi xet cuc tri/RSI tren nen DA DONG; nen dang chay khong duoc doi cuc tri hay doi diem
input bool   Score_ScanOnNewBar    = true;   // true: chi quet phan ky khi co nen moi, cac tick giua nen chi phat lai tin hieu (can Score_ConfirmOnClose + RejectOnCandleClose)
input int    ScoreHysteresis       = 5;      // Tin hieu da kich hoat trong nen: nguong STRONG/hien thi duoc ha di N diem de khong chop tat

input group "=== Loc xu huong theo phien ==="
input bool   EnableTrendFilter        = true;   // CHAN lenh nguoc xu huong ngay truoc
input bool   UseTrendScore            = false;  // Cong/tru diem theo xu huong (+15 thuan, -8 nguoc)
input bool   EnableTrendLog           = true;   // Ghi tin hieu manh kem nhan xu huong vao DIVTREND_LOG.csv
input string SessionStartHours        = "6";
input int    CounterTrendWaitHours    = 2;
input double TrendMinBodyRatio        = 0.4;
input int    TrendMinDayBars          = 8;

input group "=== Xac nhan Reject ==="
input bool   RejectOnCandleClose   = true; 
input int    RejectMaxBarsAfter    = 2;
input double RejectMinWickRatio    = 0.45;
input double RejectMinRangeATR     = 0.40;
input double RejectMinBreakATR     = 0.12;
input double RejectMinCloseBackATR = 0.015;
input bool   RejectRequireCloseDiv = false;

input group "=== Realtime Safety ==="
input bool   RT_CheckTradeTimeOnEmit = true; // Chan emit ngoai gio

input group "=== Direct EA Signal ==="
input bool   PublishToDirectEA_GV    = true;
input bool   SendOnlyStrongSignal    = true;
input int    EaResendSeconds         = 30;

input group "=== Gui phan ky HIST cu cho web ==="
input int    HistCarryPerTF        = 2;      // So phan ky HIST cu (truoc hom nay) gui kem moi cap ma/khung. 0 = tat
input int    HistCarryDays         = 7;      // Chi lay HIST cu trong N ngay (GMT+7)

//+------------------------------------------------------------------+
//| CHE DO BAT TIN HIEU: WAIT_CLOSE / EARLY / CUSTOM                 |
//+------------------------------------------------------------------+
bool EffConfirmOnClose() { return RT_EntryMode == RT_WAIT_CLOSE ? true  : (RT_EntryMode == RT_EARLY ? false : Score_ConfirmOnClose); }
bool EffScanOnNewBar()   { return RT_EntryMode == RT_WAIT_CLOSE ? true  : (RT_EntryMode == RT_EARLY ? false : Score_ScanOnNewBar); }
bool EffRejectOnClose()  { return RT_EntryMode == RT_WAIT_CLOSE ? true  : (RT_EntryMode == RT_EARLY ? false : RejectOnCandleClose); }
bool EffHiddenOnClose()  { return RT_EntryMode == RT_WAIT_CLOSE ? true  : (RT_EntryMode == RT_EARLY ? false : HiddenRequireCandleClose); }

//+------------------------------------------------------------------+
//| GLOBAL & STRUCTS                                                 |
//+------------------------------------------------------------------+
int      g_brokerToGMTOffset     = 0;
datetime g_lastBrokerOffsetSync  = 0;
datetime g_todayStartGMT7        = 0;

struct SPivot { int shift; double price; double rsi; datetime time; };

// Ung vien RT da phat hien tren nen da dong - luu lai de cac tick giua nen chi phat lai (khong quet lai)
struct SRTCand
{
   bool     isBear, isRegular;
   int      extShift;
   double   extPrice, extRSI;
   datetime extTime;
   SPivot   refPv;
   double   rejectScore;
   int      trendBonus;
   double   peakVolRatio, curRSI, lastSwingHigh;
};

struct SSymbolTFData
{
   string sym; ENUM_TIMEFRAMES tf; string tfStr; int rsiHandle; int atrHandle;
   datetime lastBullNotifyBar, lastBearNotifyBar, lastBullNotifyTime, lastBearNotifyTime;
   datetime firedBearReg, firedBearHid, firedBullReg, firedBullHid;       // nen cuc tri da kich hoat
   datetime firedBarBearReg, firedBarBearHid, firedBarBullReg, firedBarBullHid; // nen luc kich hoat
   string lastStrongSignalKey;
   string lastEaKeyBuy, lastEaKeySell;
   datetime lastEaTimeBuy, lastEaTimeSell;
   double rsiBuf[];

   // ATR cache
   double   cachedATR;
   datetime cachedATRBarTime;

   // Rejection cache (chi khi RejectOnCandleClose=true)
   bool     cachedRejValid;
   bool     cachedRejValue;
   double   cachedRejScore;
   int      cachedRejShift;
   bool     cachedRejIsBear;
   bool     cachedRejIsRegular;
   double   cachedRejLevel;
   datetime cachedRejBarTime;

   // v2.21: cache ket qua quet theo nen (chi quet lai khi co nen moi)
   datetime cacheBar;
   datetime cacheDay;
   SRTCand  cands[];
   int      candCount;
   string   cacheHistLines[];
   datetime cacheHistTimes[];
   int      cacheHistCount;
};

struct SRTLine { string text; datetime time; bool isToday; int score; };
struct STodaySignal { string sym, tfStr, type, divType, signalType, strength; datetime time, time1, time2; double price1, price2, rsi1, rsi2, score, strongThreshold, rsiDiff, volumeRatio, rejectionScore, currentRSI; int trendBonus, distanceBars; };
struct STrendCache { string sym; long dayId; int trend; };

struct SHudConfig
{
   bool enabled, showHeader, showFeatures, showRT, showHist, showToday;
   int  fontRT, fontHist, fontToday, fontHeader, startX, topMargin;
};

SSymbolTFData arrSymTF[];
STodaySignal g_todaySignals[];
STrendCache g_trendCache[];
int g_todaySignalCount = 0;
int g_heartbeatCounter = 0;
bool g_heartbeatState = false;
uint g_lastScanDurationMs = 0;
color g_statusColor = clrDimGray;
string g_statusText = "KHỞI TẠO...";
bool g_firstScanDone = false;
int g_sessionHours[];
string g_trendBlockKeys = "";
uint g_lastScanTick = 0;
string g_latestPanel = "";
int g_closedMarkets = 0;
datetime g_initTime = 0;
bool g_isNewsBlocked = false;
datetime g_lastNewsCheckTime = 0;

//+------------------------------------------------------------------+
//| FORWARD DECLARATIONS                                             |
//+------------------------------------------------------------------+
void SyncBrokerGMTOffset(bool force = false);
datetime TimeGMT7();
datetime ServerTimeToGMT7(datetime serverTime);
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
bool IsTrendAllowed(string sym, ENUM_TIMEFRAMES tf, bool isBear, datetime extTime, datetime oldTime, int &trendBonus, bool strictCounter = false);
bool IsRTQualified(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular, int shift, double price, datetime extTime, datetime firedTime, double level, datetime oldTime, bool hasReject, int &outTrendBonus, bool strictCounter = false);
bool FindDivergence(string sym, ENUM_TIMEFRAMES tf, double &buf[], bool isBear, bool isRegular, int newShift, double newPrice, double newRSI, SPivot &pivots[], bool needMonotonic, SPivot &refPv);
double GetRSI(double &buf[], int shift);
bool IsRSISwingHigh(double &buf[], int shift);
bool IsRSISwingLow(double &buf[], int shift);
double GetVolumeRatioAtShift(string sym, int shift, ENUM_TIMEFRAMES tf);
bool IsMonotonicStructure(string sym, ENUM_TIMEFRAMES tf, int shiftNew, int shiftOld, bool isBearish);
double CalcVolumeRatio(string sym, ENUM_TIMEFRAMES tf, int shift, int bars, int maLen);
bool IsReversalCandle(string sym, ENUM_TIMEFRAMES tf, int shift);
void AddTodaySignal(string sym, string tfStr, string type, string divType, string signalType, datetime time1, datetime time2, double price1, double price2, double rsi1, double rsi2, int score = 0, string strength = "", int strongThreshold = 0, double rsiDiff = 0, double volumeRatio = 0, double rejectionScore = 0, int trendBonus = 0, int distanceBars = 0, double currentRSI = 0);
void ClearOldTodaySignals();
string BuildTodaySignalsDisplay();
void Draw(string divergenceComment);
void UpdMsg(string n, string t, int x, int y, color c, int fontSize = 11, bool isBold = false);
void Cleanup(int validLineCount);
void ClearAll();
void SendDivergenceNotify(string sym, string tfStr, string divType, string direction, string timeStr);
void WriteHistoricalDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2, double volRatio);
void WriteRTDivergence(string sym, string tfStr, bool isBearish, bool isRegular, datetime t1, double rsi1, double price1, datetime t2, double rsi2, double price2);
bool IsRTDivergenceInvalidated(string sym, ENUM_TIMEFRAMES tf, bool isBearish, datetime t2, double price2);
void ClearInactiveRTDivergence(string sym, string tfStr, ENUM_TIMEFRAMES tf);
void ClearAllDivergenceData(string sym, string tfStr);
void CleanupOldSignals();
void PrintStrongSignalOnce(SSymbolTFData &data, string sym, string tfStr, string type, string divType, double entryPrice, double slPrice, datetime signalTime, string signalKey);
void WriteStrongSignalToGV(string sym, string tfStr, string type, double entryPrice, double slPrice, double highPrice, double lowPrice, bool isStrong, string divType, datetime signalTime, double score = 0);
void PublishScanSymbols(string symbols);
void PublishTodaySignals();
void AppendOlderHistLines(int h, int alreadyWritten);
void CleanupInvalidRTTodaySignals();
bool IsValidSLForDirection(string type, double entryPrice, double slPrice);
double ComputeSLPrice(bool isBear, bool isRegular, double extPrice, double refPrice, double spreadVal);
void PublishDirectSignalToEA_GV(int idx, string sym, ENUM_TIMEFRAMES tf, string side, string orderType, double entryPrice, double slPrice, double tpPrice, datetime signalTime, string signalKey);
void EmitRealtimeSignal(int idx, string sym, ENUM_TIMEFRAMES tf, string side, bool isStrong, double entryPrice, double slPrice, double tpPrice, datetime signalTime, string signalKey);
bool IsSLDistanceValid(int idx, string sym, ENUM_TIMEFRAMES tf, string side, double entry, double sl);
int CalculateRTScore(bool isBear, bool isRegular, double rsiDiff, double volRatio, double rejectScore, int trendBonus, int distanceBars, double currentRSI, double rsiDecay = 0.0);
int CalculateHiddenScore(bool isBear, double rsiDiff, double volRatio, double rejectScore, int trendBonus, int distanceBars, double currentRSI, double rsiDecay = 0.0);
int TrendScoreBonus(string sym, bool isBear, datetime extTime);
double ExtTieScore(string sym, ENUM_TIMEFRAMES tf, int shift, bool isBear);
void EmitRTMatchedCandidate(int idx, string sym, ENUM_TIMEFRAMES tf, string tfStr,
                            bool isBear, bool isRegular, int extShift, double extPrice,
                            double extRSI, datetime extTime, const SPivot &refPv,
                            double rejectScore, int trendBonus, double peakVolRatio,
                            double curRSI, double lastSwingHigh,
                            SRTLine &rtLines[], int &rtCount, datetime todayStartGMT7);

//+------------------------------------------------------------------+
//| ATR CACHE                                                        |
//+------------------------------------------------------------------+
double GetATRValue(int idx, string sym, ENUM_TIMEFRAMES tf, int p)
{
   if(idx < 0 || idx >= ArraySize(arrSymTF)) return 0;
   datetime bt = iTime(sym, tf, 0);
   if(arrSymTF[idx].cachedATRBarTime == bt && arrSymTF[idx].cachedATR > 0)
      return arrSymTF[idx].cachedATR;

   if(arrSymTF[idx].atrHandle == INVALID_HANDLE)
      arrSymTF[idx].atrHandle = iATR(sym, tf, p);
   int h = arrSymTF[idx].atrHandle;
   if(h == INVALID_HANDLE) return 0;

   double b[]; ArraySetAsSeries(b, true);
   if(CopyBuffer(h, 0, 1, 1, b) <= 0) return 0;   // ATR cua nen da dong, on dinh ca nen
   double v = (b[0] > 0 && MathIsValidNumber(b[0])) ? b[0] : 0;
   arrSymTF[idx].cachedATR = v;
   arrSymTF[idx].cachedATRBarTime = bt;
   return v;
}

//+------------------------------------------------------------------+
//| SL DISTANCE & SAFE SL FLOOR                                      |
//+------------------------------------------------------------------+
// Chi kiem tra muc toi thieu cua san, KHONG noi SL
bool IsSLDistanceValid(int idx, string sym, ENUM_TIMEFRAMES tf, string side, double entry, double sl)
{
   if(entry <= 0 || sl <= 0) return false;
   double spread = GetCurrentSpreadPrice(sym);
   double stopDist = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) *
                     SymbolInfoDouble(sym, SYMBOL_POINT);
   // SL cua BUY so voi Bid, SL cua SELL so voi Ask
   if(side == "SELL") return (sl - (entry + spread)) > stopDist;
   if(side == "BUY")  return ((entry - spread) - sl) > stopDist;
   return false;
}

// Regular: SL tai dinh/day cuc tri. Hidden: tai muc xa hon giua 2 diem. SELL cong spread.
double ComputeSLPrice(bool isBear, bool isRegular, double extPrice, double refPrice, double spreadVal)
{
   if(isBear)
      return (isRegular ? extPrice : MathMax(refPrice, extPrice)) + spreadVal;
   return isRegular ? extPrice : MathMin(refPrice, extPrice);
}

//+------------------------------------------------------------------+
//| SCORE SYSTEM                                                     |
//+------------------------------------------------------------------+
// --- Thanh phan diem dung chung (Regular + Hidden) ---
int ScoreRsiPts(double rsiDiff)
{
   double s = MathMax(0.0, MathMin(1.0, MathMax(0.0, rsiDiff) / 15.0));
   return (int)(s * 25);
}

int ScoreVolumePts(double volRatio)
{
   if(volRatio < VolumeAutoRatio) return 0;
   double denom = MathMax(0.5, VolumeAutoRatio);
   double s = MathMin(MathMax(0.0, (volRatio - VolumeAutoRatio) / denom + 0.25), 1.0);
   return (int)(s * 20);
}

int ScoreRejectPts(double rejectScore, int maxPts)
{
   return (int)(MathMax(0.0, MathMin(1.0, rejectScore)) * maxPts);
}

// Pham vi dai (fullLo..fullHi) = 10 diem, pham vi rong (halfLo..halfHi) = 5 diem
int ScoreDistancePts(int d, int fullLo, int fullHi, int halfLo, int halfHi)
{
   if(d >= fullLo && d <= fullHi) return 10;
   if(d >= halfLo && d <= halfHi) return 5;
   return 0;
}

// Phat vao tre: RSI da roi xa cuc tri (chi dung khi Score_UseExtremeRSI)
int ScoreDecayPts(double decay)
{
   if(decay >= ScoreDecayMax)  return -10;
   if(decay >= ScoreDecayWarn) return -5;
   return 0;
}

int CalculateRTScore(bool isBear, bool isRegular, double rsiDiff, double volRatio,
                     double rejectScore, int trendBonus, int distanceBars, double currentRSI, double rsiDecay)
{
   int score = ScoreRsiPts(rsiDiff) + ScoreVolumePts(volRatio) + ScoreRejectPts(rejectScore, 30);
   score += trendBonus;
   score += ScoreDistancePts(distanceBars, 8, 35, 5, 45);

   // currentRSI = RSI tai cuc tri (mac dinh) hoac RSI nen dang chay (che do v2.19)
   if(isBear)
   {
      if(currentRSI >= 65.0)      score += 5;
      else if(currentRSI >= 60.0) score += 2;
      else if(currentRSI < 50.0)  score -= 10;
      else if(currentRSI < 55.0)  score -= 5;
   }
   else
   {
      if(currentRSI <= 35.0)      score += 5;
      else if(currentRSI <= 40.0) score += 2;
      else if(currentRSI > 50.0)  score -= 10;
      else if(currentRSI > 45.0)  score -= 5;
   }
   score += ScoreDecayPts(rsiDecay);
   return MathMax(0, MathMin(100, score));
}

int CalculateHiddenScore(bool isBear, double rsiDiff, double volRatio,
                         double rejectScore, int trendBonus, int distanceBars, double currentRSI, double rsiDecay)
{
   int score = ScoreRsiPts(rsiDiff) + ScoreVolumePts(volRatio) + ScoreRejectPts(rejectScore, 25);

   if(trendBonus > 0)      score += 20;
   else if(trendBonus < 0) score -= 10;

   score += ScoreDistancePts(distanceBars, 6, 40, 5, 50);

   if(!isBear)
   {
      if(currentRSI >= 35.0 && currentRSI <= 55.0)    score += 5;
      else if(currentRSI > 62.0 || currentRSI < 28.0) score -= 6;
   }
   else
   {
      if(currentRSI >= 45.0 && currentRSI <= 65.0)    score += 5;
      else if(currentRSI < 38.0 || currentRSI > 72.0) score -= 6;
   }
   score += ScoreDecayPts(rsiDecay);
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
      bool isBuy = (side == "BUY");
      string lastKey = isBuy ? arrSymTF[idx].lastEaKeyBuy : arrSymTF[idx].lastEaKeySell;
      datetime lastAt = isBuy ? arrSymTF[idx].lastEaTimeBuy : arrSymTF[idx].lastEaTimeSell;
      if(signalKey == lastKey && (nowGmt7 - lastAt) < MathMax(1, EaResendSeconds))
         return;
      if(isBuy) { arrSymTF[idx].lastEaKeyBuy = signalKey;  arrSymTF[idx].lastEaTimeBuy = nowGmt7; }
      else      { arrSymTF[idx].lastEaKeySell = signalKey; arrSymTF[idx].lastEaTimeSell = nowGmt7; }
   }

   string symUp = sym; StringToUpper(symUp);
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

void EmitRealtimeSignal(int idx, string sym, ENUM_TIMEFRAMES tf,
                        string side, bool isStrong,
                        double entryPrice, double slPrice, double tpPrice,
                        datetime signalTime, string signalKey)
{
   if(SendOnlyStrongSignal && !isStrong) return;
   if(entryPrice <= 0 || slPrice <= 0) return;
   if(!IsValidSLForDirection(side, entryPrice, slPrice)) return;
   if(!IsSLDistanceValid(idx, sym, tf, side, entryPrice, slPrice)) return;
   if(RT_CheckTradeTimeOnEmit && !IsInTradeTime(signalTime)) return;
   PublishDirectSignalToEA_GV(idx, sym, tf, side, "MARKET", entryPrice, slPrice, tpPrice, signalTime, signalKey);
}

//+------------------------------------------------------------------+
//| HUD + TIME                                                       |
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
   MqlDateTime dt; TimeToStruct(n, dt);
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
   datetime gmt7Time = (signalTime > 0) ? ServerTimeToGMT7(signalTime) : TimeGMT7();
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

bool IsValidSLForDirection(string type, double entryPrice, double slPrice)
{
   if(entryPrice <= 0 || slPrice <= 0) return false;
   if(type == "SELL") return (slPrice > entryPrice);
   if(type == "BUY")  return (slPrice < entryPrice);
   return false;
}

//+------------------------------------------------------------------+
//| IsRejection (co cache khi RejectOnCandleClose=true)              |
//+------------------------------------------------------------------+
bool IsRejection(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular,
                 double level, int extShift, datetime oldTime, double &rejectScore)
{
   rejectScore = 0.0;

   bool useCache = EffRejectOnClose() && idx >= 0 && idx < ArraySize(arrSymTF);
   if(useCache)
   {
      datetime bt = iTime(sym, tf, 0);
      if(arrSymTF[idx].cachedRejValid
         && arrSymTF[idx].cachedRejBarTime == bt
         && arrSymTF[idx].cachedRejShift == extShift
         && arrSymTF[idx].cachedRejIsBear == isBear
         && arrSymTF[idx].cachedRejIsRegular == isRegular
         && arrSymTF[idx].cachedRejLevel == level)
      {
         rejectScore = arrSymTF[idx].cachedRejScore;
         return arrSymTF[idx].cachedRejValue;
      }
   }

   bool result = false;
   do
   {
      int confirm = EffRejectOnClose() ? 1 : 0;
      if(extShift < confirm || extShift > confirm + MathMax(0, RejectMaxBarsAfter)) break;

      double atr = GetATRValue(idx, sym, tf, 14);
      if(atr <= 0) break;

      double o = iOpen(sym, tf, confirm);
      double c = iClose(sym, tf, confirm);
      if(o <= 0 || c <= 0) break;
      if(isBear ? (c >= o) : (c <= o)) break;

      double hi = iHigh(sym, tf, confirm), lo = iLow(sym, tf, confirm);
      for(int i = confirm + 1; i <= extShift; i++)
      {
         hi = MathMax(hi, iHigh(sym, tf, i));
         lo = MathMin(lo, iLow(sym, tf, i));
      }
      double range = hi - lo;
      if(range <= 0 || range < atr * RejectMinRangeATR) break;

      double pullback = isBear ? (hi - c) / range : (c - lo) / range;
      if(pullback < RejectMinWickRatio) break;

      double wickScore = MathMin(pullback / 0.85, 1.0);
      double rangeScore = MathMin(range / (atr * 0.9), 1.0);
      rejectScore = wickScore * 0.6 + rangeScore * 0.4;

      if(isRegular)
      {
         double sweep = isBear ? (iHigh(sym, tf, extShift) - level) : (level - iLow(sym, tf, extShift));
         double back  = isBear ? (level - c) : (c - level);
         if(sweep < atr * RejectMinBreakATR || back < atr * RejectMinCloseBackATR) break;
         rejectScore = MathMin(rejectScore + 0.15, 1.0);
      }
      else
      {
         if(isBear ? (hi >= level) : (lo <= level)) break;
      }

      if(RejectRequireCloseDiv)
      {
         double closeNew = iClose(sym, tf, extShift);
         double closeOld = iClose(sym, tf, iBarShift(sym, tf, oldTime, false));
         bool wantHigher = (isBear == isRegular);
         if(wantHigher ? (closeNew <= closeOld) : (closeNew >= closeOld)) break;
      }
      result = true;
   } while(false);

   if(!result) rejectScore = 0.0;   // reject khong dat thi khong duoc cong diem

   if(useCache)
   {
      arrSymTF[idx].cachedRejValid = true;
      arrSymTF[idx].cachedRejValue = result;
      arrSymTF[idx].cachedRejScore = rejectScore;
      arrSymTF[idx].cachedRejShift = extShift;
      arrSymTF[idx].cachedRejIsBear = isBear;
      arrSymTF[idx].cachedRejIsRegular = isRegular;
      arrSymTF[idx].cachedRejLevel = level;
      arrSymTF[idx].cachedRejBarTime = iTime(sym, tf, 0);
   }
   return result;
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
   if(SweepLookbackBars <= 0) return true;
   for(int i = shift + 1; i <= shift + SweepLookbackBars; i++)
   {
      double v = isBear ? iHigh(sym, tf, i) : iLow(sym, tf, i);
      if(v <= 0) continue;
      if(isBear ? (v > price) : (v < price)) return false;
   }
   return true;
}

//+------------------------------------------------------------------+
//| IsRTQualified                                                    |
//+------------------------------------------------------------------+
bool IsRTQualified(int idx, string sym, ENUM_TIMEFRAMES tf, bool isBear, bool isRegular, int shift, double price,
                   datetime extTime, datetime firedTime, double level, datetime oldTime,
                   bool hasReject, int &outTrendBonus, bool strictCounter = false)
{
   outTrendBonus = 0;

   if(firedTime == extTime)
   {
      // Da kich hoat: bo qua loc, NHUNG van phai giu diem xu huong de diem khong tut -> STRONG khong bi doi thanh WEAK
      outTrendBonus = TrendScoreBonus(sym, isBear, extTime);
      return true;
   }

   if(isRegular && !IsSweepExtreme(sym, tf, isBear, shift, price)) return false;

   if(!IsTrendAllowed(sym, tf, isBear, extTime, oldTime, outTrendBonus, strictCounter)) return false;

   if(SignalCooldownBars > 0 && firedTime > 0)
   {
      int firedShift = iBarShift(sym, tf, firedTime, false);
      if(firedShift >= 0 && firedShift - shift < SignalCooldownBars) return false;
   }
   if(ShowOnlyStrongRT && !hasReject) return false;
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
      if(isRegular && (isBear ? (MathMax(oldRSI, newRSI) < SellMinRSI) : (MathMin(oldRSI, newRSI) > BuyMaxRSI))) continue;

      double priceBound = isBear ? MathMax(oldPrice, newPrice) : MathMin(oldPrice, newPrice);
      double rsiBound   = isBear ? MathMax(oldRSI, newRSI) + 1.0 : MathMin(oldRSI, newRSI) - 1.0;
      bool middleOk = true;
      for(int i = newShift + 1; i < pivots[j].shift; i++)
      {
         double p = isBear ? iHigh(sym, tf, i) : iLow(sym, tf, i);
         double r = GetRSI(buf, i);
         if(isBear ? (p > priceBound || r > rsiBound) : (p < priceBound || r < rsiBound))
         { middleOk = false; break; }
         // RSI da "reset" qua sau giua 2 dinh/day => la 2 song khac nhau, khong phai 1 phan ky
         if(RSIResetFloor > 0.0 && r >= 0.0 &&
            (isBear ? (r < RSIResetFloor) : (r > 100.0 - RSIResetFloor)))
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

//+------------------------------------------------------------------+
//| TREND FILTER (co cache)                                          |
//+------------------------------------------------------------------+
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

int PrevDayTrendRaw(string sym, datetime at, bool &ready)
{
   ready = false;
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
   ready = true;
   if(MathAbs(dayClose - dayOpen) / (dayHigh - dayLow) < TrendMinBodyRatio) return 0;
   return dayClose > dayOpen ? 1 : -1;
}

int PrevDayTrendCached(string sym, datetime at)
{
   long dayId = TradingDayId(at);
   for(int i = 0; i < ArraySize(g_trendCache); i++)
      if(g_trendCache[i].sym == sym && g_trendCache[i].dayId == dayId)
         return g_trendCache[i].trend;

   bool ready = false;
   int trend = PrevDayTrendRaw(sym, at, ready);
   if(!ready) return 0;          // chua du du lieu H1: lan sau tinh lai, khong luu cache
   int sz = ArraySize(g_trendCache);
   if(sz > 800) { ArrayResize(g_trendCache, 0); sz = 0; }
   ArrayResize(g_trendCache, sz + 1);
   g_trendCache[sz].sym = sym;
   g_trendCache[sz].dayId = dayId;
   g_trendCache[sz].trend = trend;
   return trend;
}

bool IsTrendAllowed(string sym, ENUM_TIMEFRAMES tf, bool isBear, datetime extTime, datetime oldTime, int &trendBonus, bool strictCounter = false)
{
   trendBonus = 0;
   if(!EnableTrendFilter && !UseTrendScore) return true;

   int trend = PrevDayTrendCached(sym, extTime);
   if(trend == 0) return true;

   bool counter = (isBear && trend > 0) || (!isBear && trend < 0);
   if(UseTrendScore) trendBonus = counter ? -8 : 15;
   if(!EnableTrendFilter || !counter) return true;

   if(strictCounter) return false;

   long newAge = 0, oldAge = 0;
   long newSession = SessionId(extTime, newAge);
   long oldSession = SessionId(oldTime, oldAge);
   string reason = "";
   if(oldSession != newSession)                   reason = "2 diem khac phien";
   else if(newAge < CounterTrendWaitHours * 3600) reason = "phien moi mo";
   if(reason != "")
   {
      string key = sym + EnumToString(tf) + (isBear ? "S" : "B") + IntegerToString((long)extTime);
      if(StringFind(g_trendBlockKeys, "|" + key + "|") < 0)
      {
         if(StringLen(g_trendBlockKeys) > 4000) g_trendBlockKeys = "";
         g_trendBlockKeys += "|" + key + "|";
         Print("[TREND] Bo qua ", (isBear ? "SELL " : "BUY "), sym, " ", EnumToString(tf),
               ": nguoc xu huong ngay truoc, ", reason);
      }
      return false;
   }
   return true;
}

// Diem xu huong thuan/nguoc (khong co side-effect, khong chan tin hieu)
int TrendScoreBonus(string sym, bool isBear, datetime extTime)
{
   if(!UseTrendScore) return 0;
   int trend = PrevDayTrendCached(sym, extTime);
   if(trend == 0) return 0;
   bool counter = (isBear && trend > 0) || (!isBear && trend < 0);
   return counter ? -8 : 15;
}

// Diem phan biet khi 2 nen co RSI va gia bang nhau (chi tinh khi that su hoa)
double ExtTieScore(string sym, ENUM_TIMEFRAMES tf, int shift, bool isBear)
{
   double h = iHigh(sym, tf, shift), l = iLow(sym, tf, shift);
   double o = iOpen(sym, tf, shift), c = iClose(sym, tf, shift);
   double range = h - l;
   if(range <= 0) return -1.0;
   double wick = isBear ? (h - MathMax(o, c)) : (MathMin(o, c) - l);
   double volR = GetVolumeRatioAtShift(sym, shift, tf);
   return (wick / range) * 2.0 + (volR >= 1.1 ? 0.5 : 0.0);
}

// Nhan de theo doi, khong anh huong tin hieu
string TrendLabel(string sym, bool isBear, datetime extTime)
{
   int trend = PrevDayTrendCached(sym, extTime);
   if(trend == 0) return "KHONG RO";
   bool counter = (isBear && trend > 0) || (!isBear && trend < 0);
   return counter ? "NGUOC" : "THUAN";
}

void LogTrendSignal(string sym, string tfStr, string side, string divType, string trendTag,
                    int score, double entry, double sl, datetime barTime)
{
   if(!EnableTrendLog) return;
   int h = FileOpen("DIVTREND_LOG.csv", FILE_READ | FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_COMMON | FILE_SHARE_READ);
   if(h == INVALID_HANDLE)
   {
      Print("[TREND LOG] Khong mo duoc DIVTREND_LOG.csv (dang mo trong Excel?) loi ", GetLastError());
      return;
   }
   if(FileSize(h) == 0) FileWriteString(h, "TimeGMT7,Symbol,TF,Side,Div,Trend,Score,Entry,SL\r\n");
   FileSeek(h, 0, SEEK_END);
   int digits = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   FileWriteString(h, TimeToString(ServerTimeToGMT7(barTime), TIME_DATE | TIME_MINUTES) + "," + sym + "," + tfStr + "," +
                   side + "," + divType + "," + trendTag + "," + IntegerToString(score) + "," +
                   DoubleToString(entry, digits) + "," + DoubleToString(sl, digits) + "\r\n");
   FileClose(h);
}

//+------------------------------------------------------------------+
//| VOLUME + MISC                                                    |
//+------------------------------------------------------------------+
// Che do "xac nhan khi dong nen" co hieu luc day du (RT khong phu thuoc nen dang chay)
bool ConfirmGateActive()
{
   return EffConfirmOnClose() && EffRejectOnClose() && (!RT_EnableHidden || EffHiddenOnClose());
}

double GetVolumeRatioAtShift(string sym, int shift, ENUM_TIMEFRAMES tf)
{
   int bars = Bars(sym, tf);
   if(shift < 0 || shift >= bars) return 0;
   const int MA_LEN = 11;
   double bestVolRatio = 0;
   bestVolRatio = MathMax(bestVolRatio, CalcVolumeRatio(sym, tf, shift, bars, MA_LEN));
   int minVolShift = ConfirmGateActive() ? 1 : 0;   // khong tinh volume nen dang chay (chua day du)
   if(shift - 1 >= minVolShift)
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
   arrSymTF[idx].cachedATR = 0;
   arrSymTF[idx].cachedATRBarTime = 0;
   arrSymTF[idx].cachedRejValid = false;
   arrSymTF[idx].cachedRejScore = 0;
   arrSymTF[idx].cachedRejShift = -1;
   arrSymTF[idx].cacheBar = 0;
   arrSymTF[idx].cacheDay = 0;
   arrSymTF[idx].candCount = 0;
   arrSymTF[idx].cacheHistCount = 0;
   ArraySetAsSeries(arrSymTF[idx].rsiBuf, true);
   return idx;
}

//+------------------------------------------------------------------+
//| SIGNAL OUTPUT                                                    |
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

   string symUp = sym; StringToUpper(symUp);
   string prefix = "DIVSIGNAL_" + symUp + "_" + tfStr + "_";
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
   // Ghi payload truoc, ACTIVE cuoi cung de ben doc khong thay ban ghi nua chung.
   GlobalVariableSet(prefix + type + "_TIME", (double)TimeGMT7());
   GlobalVariableSet(prefix + type + "_ACTIVE", 1);
}

bool IsRTDivergenceInvalidated(string sym, ENUM_TIMEFRAMES tf, bool isBearish, datetime t2, double price2)
{
   if(t2 <= 0 || price2 <= 0) return true;

   int divShift = iBarShift(sym, tf, t2, false);
   if(divShift < 0) return false;

   // Du so nen xac nhan swing (hoac vuot cua so RT) -> tat RT de nhung cho HIST
   int confirmBars = MathMax(1, MS_SwingBars);
   if(divShift >= confirmBars || divShift > MS_BARS_DEFAULT) return true;

   // Bi pha vo cuc tri T2 -> tat RT
   for(int i = divShift - 1; i >= 0; i--)
   {
      if(isBearish)
      {
         double hi = iHigh(sym, tf, i);
         if(hi > 0 && hi > price2) return true;
      }
      else
      {
         double lo = iLow(sym, tf, i);
         if(lo > 0 && lo < price2) return true;
      }
   }
   return false;
}

void ClearInactiveRTDivergence(string sym, string tfStr, ENUM_TIMEFRAMES tf)
{
   if(!EnableSignalOutput) return;
   string prefix = "DIVDATA_" + sym + "_" + tfStr + "_";

   if(GlobalVariableCheck(prefix + "BEAR_ACTIVE") && GlobalVariableGet(prefix + "BEAR_ACTIVE") == 1)
   {
      datetime t2 = GlobalVariableCheck(prefix + "BEAR_T2") ? (datetime)GlobalVariableGet(prefix + "BEAR_T2") : 0;
      double price2 = GlobalVariableCheck(prefix + "BEAR_PRICE2") ? GlobalVariableGet(prefix + "BEAR_PRICE2") : 0.0;
      if(IsRTDivergenceInvalidated(sym, tf, true, t2, price2))
         GlobalVariableSet(prefix + "BEAR_ACTIVE", 0);
   }

   if(GlobalVariableCheck(prefix + "BULL_ACTIVE") && GlobalVariableGet(prefix + "BULL_ACTIVE") == 1)
   {
      datetime t2 = GlobalVariableCheck(prefix + "BULL_T2") ? (datetime)GlobalVariableGet(prefix + "BULL_T2") : 0;
      double price2 = GlobalVariableCheck(prefix + "BULL_PRICE2") ? GlobalVariableGet(prefix + "BULL_PRICE2") : 0.0;
      if(IsRTDivergenceInvalidated(sym, tf, false, t2, price2))
         GlobalVariableSet(prefix + "BULL_ACTIVE", 0);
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
   datetime nowGmt7 = TimeGMT7();
   for(int i = 0; i < ArraySize(arrSymTF); i++)
   {
      string symUp = arrSymTF[i].sym; StringToUpper(symUp);
      string tfUp  = arrSymTF[i].tfStr; StringToUpper(tfUp);
      string prefix = "DIVSIGNAL_" + symUp + "_" + tfUp + "_";
      if(GlobalVariableCheck(prefix + "TIME"))
      {
         if(nowGmt7 - (datetime)GlobalVariableGet(prefix + "TIME") > SignalExpirySeconds)
            GlobalVariableSet(prefix + "ACTIVE", 0);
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
}

void AddTodaySignal(string sym, string tfStr, string type, string divType, string signalType, datetime time1, datetime time2, double price1, double price2, double rsi1, double rsi2, int score, string strength, int strongThreshold, double rsiDiff, double volumeRatio, double rejectionScore, int trendBonus, int distanceBars, double currentRSI)
{
   for(int i = 0; i < g_todaySignalCount; i++)
   {
      if(g_todaySignals[i].sym == sym && g_todaySignals[i].tfStr == tfStr &&
         g_todaySignals[i].type == type && g_todaySignals[i].signalType == signalType)
      {
         if(signalType == "RT")
         {
            g_todaySignals[i].divType = divType;
            g_todaySignals[i].time = time2;
            g_todaySignals[i].time1 = (time1 > 0) ? time1 : time2;
            g_todaySignals[i].time2 = (time2 > 0) ? time2 : time1;
            g_todaySignals[i].price1 = price1;
            g_todaySignals[i].price2 = price2;
            g_todaySignals[i].rsi1 = rsi1;
            g_todaySignals[i].rsi2 = rsi2;
            g_todaySignals[i].score = score;
            g_todaySignals[i].strength = strength;
            g_todaySignals[i].strongThreshold = strongThreshold;
            g_todaySignals[i].rsiDiff = rsiDiff;
            g_todaySignals[i].volumeRatio = volumeRatio;
            g_todaySignals[i].rejectionScore = rejectionScore;
            g_todaySignals[i].trendBonus = trendBonus;
            g_todaySignals[i].distanceBars = distanceBars;
            g_todaySignals[i].currentRSI = currentRSI;
            return;
         }
         if(g_todaySignals[i].time == time2) return;
      }
   }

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
   g_todaySignals[idx].score = score;
   g_todaySignals[idx].strength = strength;
   g_todaySignals[idx].strongThreshold = strongThreshold;
   g_todaySignals[idx].rsiDiff = rsiDiff;
   g_todaySignals[idx].volumeRatio = volumeRatio;
   g_todaySignals[idx].rejectionScore = rejectionScore;
   g_todaySignals[idx].trendBonus = trendBonus;
   g_todaySignals[idx].distanceBars = distanceBars;
   g_todaySignals[idx].currentRSI = currentRSI;
   g_todaySignalCount++;
}

void PublishTodaySignals()
{
   static datetime lastPublish = 0;
   datetime now = TimeGMT7();
   if(now - lastPublish < 3) return;
   lastPublish = now;

   int h = FileOpen("DIVTODAY_SIGNALS.txt", FILE_WRITE | FILE_TXT | FILE_COMMON | FILE_SHARE_READ);
   if(h == INVALID_HANDLE) return;
   FileWriteString(h, "TIME|" + IntegerToString((int)now) + "\r\n");
   for(int i = 0; i < g_todaySignalCount; i++)
   {
      string direction = (g_todaySignals[i].type == "BEAR") ? "SELL" : "BUY";
      string line = StringFormat("%s|%s|%s|%s|%s|%d|%.8f|%.8f|%.2f|%.2f|%d|%d|%d|%s|%d|%.3f|%.3f|%.3f|%d|%d|%.3f\r\n",
         g_todaySignals[i].sym, g_todaySignals[i].tfStr, direction, g_todaySignals[i].divType,
         g_todaySignals[i].signalType, (int)g_todaySignals[i].time,
         g_todaySignals[i].price1, g_todaySignals[i].price2,
         g_todaySignals[i].rsi1, g_todaySignals[i].rsi2,
         (int)g_todaySignals[i].time1, (int)g_todaySignals[i].time2,
         (int)g_todaySignals[i].score, g_todaySignals[i].strength,
         (int)g_todaySignals[i].strongThreshold, g_todaySignals[i].rsiDiff,
         g_todaySignals[i].volumeRatio, g_todaySignals[i].rejectionScore,
         g_todaySignals[i].trendBonus, g_todaySignals[i].distanceBars,
         g_todaySignals[i].currentRSI);
      FileWriteString(h, line);
   }
   AppendOlderHistLines(h, g_todaySignalCount);
   FileClose(h);
}

// Gui kem cac phan ky HIST cu (doc tu bien toan cuc DIVDATA_*_HIST_*) de web ve 2 phan ky gan nhat
// khi hom nay chua du. Dat cuoi file nen khong chen mat tin hieu hom nay khi toi da 200 dong.
void AppendOlderHistLines(int h, int alreadyWritten)
{
   if(HistCarryPerTF <= 0 || ArraySize(arrSymTF) <= 0) return;
   datetime gmt7Now = TimeGMT7();
   datetime todayStart = gmt7Now - (gmt7Now % 86400);
   datetime oldestAllowed = todayStart - (datetime)(MathMax(1, HistCarryDays) * 86400);
   int budget = 195 - alreadyWritten;
   string types[2] = {"BEAR", "BULL"};
   for(int idx = 0; idx < ArraySize(arrSymTF) && budget > 0; idx++)
   {
      string sym = arrSymTF[idx].sym, tfStr = arrSymTF[idx].tfStr;
      string prefix = "DIVDATA_" + sym + "_" + tfStr + "_HIST_";
      datetime bestT[]; string bestLine[];
      ArrayResize(bestT, 0); ArrayResize(bestLine, 0);
      for(int ty = 0; ty < 2; ty++)
      {
         for(int slot = 0; slot < 20; slot++)
         {
            string base = prefix + types[ty] + "_" + IntegerToString(slot);
            if(!GlobalVariableCheck(base + "_TIME") || !GlobalVariableCheck(base + "_ACTIVE") ||
               GlobalVariableGet(base + "_ACTIVE") < 0.5) continue;
            datetime t2 = (datetime)GlobalVariableGet(base + "_T2");
            datetime t1 = (datetime)GlobalVariableGet(base + "_T1");
            if(t2 <= 0 || t1 <= 0 || t2 <= t1) continue;
            datetime g7 = ServerTimeToGMT7(t2);
            if(g7 >= todayStart || g7 < oldestAllowed) continue;   // hom nay da co trong danh sach chinh
            double r1 = GlobalVariableGet(base + "_RSI1"), r2 = GlobalVariableGet(base + "_RSI2");
            double p1 = GlobalVariableGet(base + "_PRICE1"), p2 = GlobalVariableGet(base + "_PRICE2");
            if(r1 < 0 || r1 > 100 || r2 < 0 || r2 > 100 || p1 <= 0 || p2 <= 0) continue;
            bool isReg = GlobalVariableCheck(base + "_ISREG") && GlobalVariableGet(base + "_ISREG") > 0.5;
            string dir = (ty == 0) ? "SELL" : "BUY";
            string line = StringFormat("%s|%s|%s|%s|HIST|%d|%.8f|%.8f|%.2f|%.2f|%d|%d|0||0|0.000|0.000|0.000|0|0|0.000\r\n",
               sym, tfStr, dir, isReg ? "Reg" : "Hid", (int)t2, p1, p2, r1, r2, (int)t1, (int)t2);
            int n = ArraySize(bestT);
            ArrayResize(bestT, n + 1); ArrayResize(bestLine, n + 1);
            bestT[n] = t2; bestLine[n] = line;
         }
      }
      // Chon HistCarryPerTF dong moi nhat (hai chieu gop chung)
      for(int k = 0; k < HistCarryPerTF && budget > 0; k++)
      {
         int bi = -1;
         for(int i = 0; i < ArraySize(bestT); i++)
            if(bestT[i] > 0 && (bi < 0 || bestT[i] > bestT[bi])) bi = i;
         if(bi < 0) break;
         FileWriteString(h, bestLine[bi]);
         bestT[bi] = 0;
         budget--;
      }
   }
}

void CleanupInvalidRTTodaySignals()
{
   for(int i = g_todaySignalCount - 1; i >= 0; i--)
   {
      if(g_todaySignals[i].signalType == "RT")
      {
         string prefix = "DIVDATA_" + g_todaySignals[i].sym + "_" + g_todaySignals[i].tfStr + "_";
         string type = g_todaySignals[i].type;
         bool active = GlobalVariableCheck(prefix + type + "_ACTIVE") &&
                       GlobalVariableGet(prefix + type + "_ACTIVE") == 1;
         if(!active)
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
   if(tfs == "") tfs = "NONE";

   int startH = GetGvInt("GV_Dash_TradingStartHour", ScanStartHour);
   int endH   = GetGvInt("GV_Dash_TradingEndHour", ScanEndHour);
   string hrStr = IsTimeFilterEnabledEffective() ? StringFormat("%02d-%02dh GMT+7", startH, endH) : "24/7";
   string newsStr = IsNewsFilterEnabledEffective() ? (g_isNewsBlocked ? "News:BLOCK" : "News:OK") : "News:OFF";

   return StringFormat("// TF:%s | %s | %s | Vol>=%.1f | MinScore:%d | Hid:%s | EA:%s",
                       tfs, hrStr, newsStr, VolumeAutoRatio, MinStrongScore,
                       RT_EnableHidden ? IntegerToString(HiddenMinScore) : "OFF",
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
   g_isNewsBlocked = false;
   g_lastNewsCheckTime = 0;
   ArrayResize(g_todaySignals, 0);
   ArrayResize(g_trendCache, 0);
   g_todaySignalCount = 0;
   CleanupOldSignals();
   // Xoa du lieu phan ky H1 con lai tu ban cu
   for(int s = 0; s < SymbolsTotal(true); s++)
      ClearAllDivergenceData(SymbolName(s, true), "H1");

   Print("═══════════════════════════════════════════");
   Print("RSI Divergence Realtime PRO v2.21");
   Print("   Dung voi TRADE_V9_PAPER (v3.29) | SL theo dinh/day cuc tri");
   Print("   MinStrongScore = ", MinStrongScore, " | HiddenMinScore = ", HiddenMinScore);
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
         ClearInactiveRTDivergence(sym, "M15", PERIOD_M15);
         if(marketOpen) ProcessSymbolTF(idx, rtLines, rtCount, histLines, histTimes, histCount);
         if(scannedSymbols != "") scannedSymbols += ";";
         scannedSymbols += sym + "|M15";
      }
      // Dong H1 chi de ServerConnector tai nen cho chart web
      if(PublishH1Candles)
      {
         if(scannedSymbols != "") scannedSymbols += ";";
         scannedSymbols += sym + "|H1";
      }
   }
   PublishScanSymbols(scannedSymbols);
   g_lastScanDurationMs = GetTickCount() - scanStartMs;

   string dc = "";

   if(rtCount > 0)
   {
      for(int i = 0; i < rtCount - 1; i++)
         for(int j = i + 1; j < rtCount; j++)
            if(rtLines[i].score < rtLines[j].score || (rtLines[i].score == rtLines[j].score && rtLines[i].time < rtLines[j].time))
            {
               SRTLine t = rtLines[i];
               rtLines[i] = rtLines[j];
               rtLines[j] = t;
            }

      string gc = "--- RT SIGNALS (Score) ---\n\n";
      int shownRT = 0;
      for(int i = 0; i < rtCount; i++)
      {
         if(rtLines[i].isToday && (StringFind(rtLines[i].text, "[Reg]") >= 0 || (RT_EnableHidden && StringFind(rtLines[i].text, "[Hid]") >= 0)))
         {
            gc += rtLines[i].text + "\n";
            shownRT++;
         }
      }
      if(shownRT == 0) gc = "Scanning...";
      dc = gc;
   }
   else
   {
      dc = "Scanning...";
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
//| EMIT MATCHED RT CANDIDATE                                        |
//+------------------------------------------------------------------+
void EmitRTMatchedCandidate(int idx, string sym, ENUM_TIMEFRAMES tf, string tfStr,
                            bool isBear, bool isRegular, int extShift, double extPrice,
                            double extRSI, datetime extTime, const SPivot &refPv,
                            double rejectScore, int trendBonus, double peakVolRatio,
                            double curRSI, double lastSwingHigh,
                            SRTLine &rtLines[], int &rtCount, datetime todayStartGMT7)
{
   int minReqScore = isRegular ? MinDisplayScore : HiddenMinScore;
   double rsiDiff = isBear ? (isRegular ? (refPv.rsi - extRSI) : (extRSI - refPv.rsi))
                           : (isRegular ? (extRSI - refPv.rsi) : (refPv.rsi - extRSI));
   int distanceBars = refPv.shift - extShift;

   datetime firedTime = 0;
   if(isBear) firedTime = isRegular ? arrSymTF[idx].firedBearReg : arrSymTF[idx].firedBearHid;
   else       firedTime = isRegular ? arrSymTF[idx].firedBullReg : arrSymTF[idx].firedBullHid;
   bool alreadyFired = (firedTime == extTime);
   int hys = alreadyFired ? MathMax(0, ScoreHysteresis) : 0;   // tin hieu da kich hoat: ha nguong de khong chop tat

   // Vung RSI: tai cuc tri (on dinh theo tick) thay vi RSI nen dang chay; kem phat "vao tre" neu RSI da roi xa
   double zoneRSI = Score_UseExtremeRSI ? extRSI : curRSI;
   double decay = 0.0;
   if(Score_UseExtremeRSI && extShift > 0)
      decay = MathMax(0.0, isBear ? (extRSI - curRSI) : (curRSI - extRSI));

   int score = isRegular
      ? CalculateRTScore(isBear, true, rsiDiff, peakVolRatio, rejectScore, trendBonus, distanceBars, zoneRSI, decay)
      : CalculateHiddenScore(isBear, rsiDiff, peakVolRatio, rejectScore, trendBonus, distanceBars, zoneRSI, decay);

   if(score < minReqScore - hys) return;

   datetime gmt7Time = ServerTimeToGMT7(extTime);
   string timeStr = TimeToString(gmt7Time, TIME_DATE | TIME_MINUTES);
   double spreadVal = GetCurrentSpreadPrice(sym);
   double currentPrice = isBear ? SymbolInfoDouble(sym, SYMBOL_BID) : SymbolInfoDouble(sym, SYMBOL_ASK);
   if(currentPrice <= 0) return;

   int strongThreshold = isRegular ? MinStrongScore : MathMax(HiddenMinScore, MinStrongScore);
   // Chi la STRONG khi dat diem VA co nen reject (da kich hoat thi duoc ha nguong theo hysteresis)
   bool isCurrentlyStrong = (score >= strongThreshold - hys) && (rejectScore > 0.0);
   datetime currentBar = iTime(sym, tf, 0);

   bool isNewStrong = isCurrentlyStrong && (firedTime != extTime);
   if(isNewStrong)
   {
      if(isBear)
      {
         if(isRegular) { arrSymTF[idx].firedBearReg = extTime; arrSymTF[idx].firedBarBearReg = currentBar; }
         else          { arrSymTF[idx].firedBearHid = extTime; arrSymTF[idx].firedBarBearHid = currentBar; }
      }
      else
      {
         if(isRegular) { arrSymTF[idx].firedBullReg = extTime; arrSymTF[idx].firedBarBullReg = currentBar; }
         else          { arrSymTF[idx].firedBullHid = extTime; arrSymTF[idx].firedBarBullHid = currentBar; }
      }
   }

   // SL phai nam tai cuc tri THAT cua gia: quet moi nen tu nen cuc tri RSI (+1 nen ben trai)
   // den nen dang chay. Truoc day chi lay high/low cua dung nen RSI cuc tri nen gia
   // lap dinh/day moi (RSI cao hon) se xuyen SL.
   double slExt = extPrice;
   for(int q = 0; q <= extShift + 1; q++)
   {
      double qv = isBear ? iHigh(sym, tf, q) : iLow(sym, tf, q);
      if(qv <= 0) continue;
      slExt = isBear ? MathMax(slExt, qv) : MathMin(slExt, qv);
   }
   double slPrice = ComputeSLPrice(isBear, isRegular, slExt, refPv.price, spreadVal);

   string strengthTag = isCurrentlyStrong ? " [STRONG " + IntegerToString(score) + "]" : " [WEAK " + IntegerToString(score) + "]";
   string dirLabel = isBear ? "SELL" : "BUY";
   string divLabel = isRegular ? "Reg" : "Hid";
   string divUpper = isRegular ? "REG" : "HID";
   string sideTag  = isBear ? "[SELL-RT]" : "[BUY-RT]";

   ArrayResize(rtLines, rtCount + 1);
   string trendTag = TrendLabel(sym, isBear, extTime);
   // Chi hien gio va nhan ngan de dong chu khong vuot 63 ky tu cua MT5
   string shortTag = (trendTag == "KHONG RO") ? " ?" : " " + trendTag;
   rtLines[rtCount].text = sideTag + " [" + tfStr + "] " + sym + " [" + divLabel + "] " +
                           TimeToString(gmt7Time, TIME_MINUTES) + strengthTag + shortTag;
   rtLines[rtCount].time = extTime;
   rtLines[rtCount].isToday = (gmt7Time >= todayStartGMT7);
   rtLines[rtCount].score = score;
   rtCount++;

   WriteRTDivergence(sym, tfStr, isBear, isRegular, refPv.time, refPv.rsi, refPv.price, extTime, extRSI, extPrice);
   if(gmt7Time >= todayStartGMT7)
      AddTodaySignal(sym, tfStr, isBear ? "BEAR" : "BULL", divLabel, "RT", refPv.time, extTime, refPv.price, extPrice, refPv.rsi, extRSI, score, isCurrentlyStrong ? "STRONG" : "WEAK", strongThreshold, rsiDiff, peakVolRatio, rejectScore, trendBonus, distanceBars, curRSI);

   string sigKey = sym + "|" + tfStr + "|" + dirLabel + "|" + divLabel + "|" + IntegerToString(extTime);

   // EA chi nhan tin hieu mang gio cua nen dang chay.
   // Tin hieu manh duoc gui lai (moi EaResendSeconds) trong chinh nen kich hoat, sang nen khac thi thoi.
   datetime firedBar = isBear ? (isRegular ? arrSymTF[idx].firedBarBearReg : arrSymTF[idx].firedBarBearHid)
                              : (isRegular ? arrSymTF[idx].firedBarBullReg : arrSymTF[idx].firedBarBullHid);
   bool strongForEA = isCurrentlyStrong && (firedBar == currentBar);
   bool weakAllowed = !SendOnlyStrongSignal && (extTime == currentBar);

   if(extTime >= g_initTime && IsNewsSafe() && (strongForEA || weakAllowed))
      EmitRealtimeSignal(idx, sym, tf, dirLabel, strongForEA, currentPrice, slPrice, 0.0, currentBar, sigKey);

   if(isNewStrong && extTime >= g_initTime && IsNewsSafe() && IsInTradeTime(currentBar) &&
      IsValidSLForDirection(dirLabel, currentPrice, slPrice))
   {
      double hiRef = isBear ? slPrice : lastSwingHigh;
      double loRef = isBear ? refPv.price : slPrice;
      WriteStrongSignalToGV(sym, tfStr, dirLabel, currentPrice, slPrice, hiRef, loRef, true, divUpper, currentBar, score);
      PrintStrongSignalOnce(arrSymTF[idx], sym, tfStr, dirLabel, divLabel, currentPrice, slPrice, currentBar, sigKey);
      Print("[TREND] ", sym, " ", tfStr, " ", dirLabel, " ", divLabel, " | xu huong ngay truoc: ", trendTag,
            " | diem ", score);
      LogTrendSignal(sym, tfStr, dirLabel, divLabel, trendTag, score, currentPrice, slPrice, currentBar);
   }

   if(isNewStrong && extTime >= g_initTime && IsNewsSafe())
   {
      datetime curLastBar = isBear ? arrSymTF[idx].lastBearNotifyBar : arrSymTF[idx].lastBullNotifyBar;
      datetime curLastTm  = isBear ? arrSymTF[idx].lastBearNotifyTime : arrSymTF[idx].lastBullNotifyTime;
      if(extTime != curLastBar)
      {
         datetime now2 = TimeGMT7();
         if(EnablePushNotify && now2 - curLastTm >= MathMax(1, NotifyCooldownMinutes) * 60)
         {
            SendDivergenceNotify(sym, tfStr, divLabel, dirLabel, timeStr);
            if(isBear)
            {
               arrSymTF[idx].lastBearNotifyTime = now2;
               arrSymTF[idx].lastBearNotifyBar  = extTime;
            }
            else
            {
               arrSymTF[idx].lastBullNotifyTime = now2;
               arrSymTF[idx].lastBullNotifyBar  = extTime;
            }
         }
      }
   }
}

//+------------------------------------------------------------------+
//| CACHE UNG VIEN RT + PHAT LAI GIUA NEN                            |
//+------------------------------------------------------------------+
void EmitAndCache(int idx, string sym, ENUM_TIMEFRAMES tf, string tfStr,
                  bool isBear, bool isRegular, int extShift, double extPrice,
                  double extRSI, datetime extTime, const SPivot &refPv,
                  double rejectScore, int trendBonus, double peakVolRatio,
                  double curRSI, double lastSwingHigh,
                  SRTLine &rtLines[], int &rtCount, datetime todayStartGMT7)
{
   int n = arrSymTF[idx].candCount;
   ArrayResize(arrSymTF[idx].cands, n + 1);
   arrSymTF[idx].cands[n].isBear = isBear;
   arrSymTF[idx].cands[n].isRegular = isRegular;
   arrSymTF[idx].cands[n].extShift = extShift;
   arrSymTF[idx].cands[n].extPrice = extPrice;
   arrSymTF[idx].cands[n].extRSI = extRSI;
   arrSymTF[idx].cands[n].extTime = extTime;
   arrSymTF[idx].cands[n].refPv = refPv;
   arrSymTF[idx].cands[n].rejectScore = rejectScore;
   arrSymTF[idx].cands[n].trendBonus = trendBonus;
   arrSymTF[idx].cands[n].peakVolRatio = peakVolRatio;
   arrSymTF[idx].cands[n].curRSI = curRSI;
   arrSymTF[idx].cands[n].lastSwingHigh = lastSwingHigh;
   arrSymTF[idx].candCount = n + 1;

   EmitRTMatchedCandidate(idx, sym, tf, tfStr, isBear, isRegular, extShift, extPrice, extRSI, extTime, refPv,
                          rejectScore, trendBonus, peakVolRatio, curRSI, lastSwingHigh,
                          rtLines, rtCount, todayStartGMT7);
}

// Tick giua nen: khong quet pivot/phan ky/volume/reject nua. Chi phat lai cac ung vien da xac nhan
// (diem, SL theo gia hien tai, gui EA, tin tuc, gio giao dich van duoc xet lai moi lan).
void ReplayCachedRT(int idx, SRTLine &rtLines[], int &rtCount, string &histLines[], datetime &histTimes[],
                    int &histCount, datetime todayStartGMT7)
{
   string sym = arrSymTF[idx].sym;
   ENUM_TIMEFRAMES tf = arrSymTF[idx].tf;
   string tfStr = arrSymTF[idx].tfStr;

   for(int h = 0; h < arrSymTF[idx].cacheHistCount; h++)
   {
      ArrayResize(histLines, histCount + 1);
      ArrayResize(histTimes, histCount + 1);
      histLines[histCount] = arrSymTF[idx].cacheHistLines[h];
      histTimes[histCount] = arrSymTF[idx].cacheHistTimes[h];
      histCount++;
   }

   for(int c = 0; c < arrSymTF[idx].candCount; c++)
   {
      SRTCand cd = arrSymTF[idx].cands[c];
      // Regular: nen dang chay da pha cuc tri => huy (giong dieu kien luc quet)
      if(cd.isRegular && (cd.isBear ? (iHigh(sym, tf, 0) > cd.extPrice) : (iLow(sym, tf, 0) < cd.extPrice))) continue;
      EmitRTMatchedCandidate(idx, sym, tf, tfStr, cd.isBear, cd.isRegular, cd.extShift, cd.extPrice, cd.extRSI,
                             cd.extTime, cd.refPv, cd.rejectScore, cd.trendBonus, cd.peakVolRatio, cd.curRSI,
                             cd.lastSwingHigh, rtLines, rtCount, todayStartGMT7);
   }
}

//+------------------------------------------------------------------+
//| PROCESS SYMBOL TF                                                |
//+------------------------------------------------------------------+
void ProcessSymbolTF(int idx, SRTLine &rtLines[], int &rtCount, string &histLines[], datetime &histTimes[], int &histCount)
{
   string sym = arrSymTF[idx].sym;
   ENUM_TIMEFRAMES tf = arrSymTF[idx].tf;
   string tfStr = arrSymTF[idx].tfStr;
   int rsiHandle = arrSymTF[idx].rsiHandle;
   if(rsiHandle == INVALID_HANDLE) return;

   bool useGate = EffScanOnNewBar() && ConfirmGateActive();
   datetime bar0 = useGate ? iTime(sym, tf, 0) : 0;
   datetime nowG7 = TimeGMT7();
   datetime dayG7 = nowG7 - (nowG7 % 86400);
   if(useGate && bar0 > 0 && arrSymTF[idx].cacheBar == bar0 && arrSymTF[idx].cacheDay == dayG7)
   {
      ReplayCachedRT(idx, rtLines, rtCount, histLines, histTimes, histCount, dayG7);
      return;
   }
   arrSymTF[idx].cacheBar = 0;
   arrSymTF[idx].candCount = 0;
   arrSymTF[idx].cacheHistCount = 0;

   int readCount = MS_BARS_DEFAULT + 50;
   if(CopyBuffer(rsiHandle, 0, 0, readCount, arrSymTF[idx].rsiBuf) < readCount) return;

   SPivot highs[], lows[];
   int highCount = CollectPivots(sym, tf, arrSymTF[idx].rsiBuf, true, highs);
   int lowCount  = CollectPivots(sym, tf, arrSymTF[idx].rsiBuf, false, lows);

   // HISTORICAL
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
      string divShort = bestBearIsReg ? "Reg" : "Hid";
      WriteHistoricalDivergence(sym, tfStr, true, bestBearIsReg, bestBearT1, bestBearR1, bestBearH1, bestBearT2, bestBearR2, bestBearH2, bestBearVol);
      if(gmt7Time >= todayStartGMT7)
         AddTodaySignal(sym, tfStr, "BEAR", divShort, "HIST", bestBearT1, bestBearT2, bestBearH1, bestBearH2, bestBearR1, bestBearR2);
   }
   if(bestBullT2 > 0)
   {
      datetime gmt7Time = ServerTimeToGMT7(bestBullT2);
      string divShort = bestBullIsReg ? "Reg" : "Hid";
      WriteHistoricalDivergence(sym, tfStr, false, bestBullIsReg, bestBullT1, bestBullR1, bestBullP1, bestBullT2, bestBullR2, bestBullP2, bestBullVol);
      if(gmt7Time >= todayStartGMT7)
         AddTodaySignal(sym, tfStr, "BULL", divShort, "HIST", bestBullT1, bestBullT2, bestBullP1, bestBullP2, bestBullR1, bestBullR2);
   }

   int histStart = histCount;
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

   if(useGate)
   {
      int hn = histCount - histStart;
      ArrayResize(arrSymTF[idx].cacheHistLines, hn);
      ArrayResize(arrSymTF[idx].cacheHistTimes, hn);
      for(int hh = 0; hh < hn; hh++)
      {
         arrSymTF[idx].cacheHistLines[hh] = histLines[histStart + hh];
         arrSymTF[idx].cacheHistTimes[hh] = histTimes[histStart + hh];
      }
      arrSymTF[idx].cacheHistCount = hn;
   }

   // ====================== REALTIME ======================
   // Khong ep ACTIVE = 0 o day: duy tri line RT den khi du nen xac nhan (nhung cho HIST)
   // hoac bi pha vo; neu co cuc tri moi hop le thi cap nhat/ve lai theo cuc tri moi.
   SPivot refPv;
   double lastSwingHigh = highCount > 0 ? highs[highCount - 1].price : 0;
   double curRSI = GetRSI(arrSymTF[idx].rsiBuf, EffConfirmOnClose() ? 1 : 0);   // RSI nen da dong gan nhat

   int minRegShift = EffConfirmOnClose() ? 1 : 0;
   int startRT = MathMax(minRegShift, MathMax(0, MS_SwingBars - 1));   // v2.19 gom ca nen dang chay; v2.20 chi nen da dong
   // --- BEARISH REGULAR ---
   if(highCount > 0)
   {
      double rtMaxRSI = -DBL_MAX, priceAtMaxRSI = 0;
      datetime timeAtMaxRSI = 0;
      int rtMaxRSIShift = -1;

      for(int i = startRT; i >= minRegShift; i--)
      {
         double curR = GetRSI(arrSymTF[idx].rsiBuf, i);
         double curH = iHigh(sym, tf, i);
         double range = curH - iLow(sym, tf, i);
         if(curR < 0 || curH <= 0 || range <= 0) continue;

         bool betterRSI = (curR > rtMaxRSI + 0.000001);
         bool equalRSI  = (MathAbs(curR - rtMaxRSI) <= 0.000001);
         if(betterRSI || (equalRSI && (curH > priceAtMaxRSI ||
                                      (curH == priceAtMaxRSI &&
                                       ExtTieScore(sym, tf, i, true) > ExtTieScore(sym, tf, rtMaxRSIShift, true)))))
         {
            rtMaxRSI = curR;
            priceAtMaxRSI = curH;
            timeAtMaxRSI = iTime(sym, tf, i);
            rtMaxRSIShift = i;
         }
      }

      if(rtMaxRSIShift >= 0 && rtMaxRSI >= RTSellMinCurrentRSI &&
         !(EffConfirmOnClose() && iHigh(sym, tf, 0) > priceAtMaxRSI) &&   // nen dang chay da pha dinh => huy

         FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, true, true,
                        rtMaxRSIShift, priceAtMaxRSI, rtMaxRSI,
                        highs, RT_RequireMonotonicMove, refPv))
      {
         double rejectScore = 0;
         bool rejected = IsRejection(idx, sym, tf, true, true, refPv.price,
                                     rtMaxRSIShift, refPv.time, rejectScore);
         int trendBonus = 0;
         if(IsRTQualified(idx, sym, tf, true, true, rtMaxRSIShift, priceAtMaxRSI,
                          timeAtMaxRSI, arrSymTF[idx].firedBearReg, refPv.price,
                          refPv.time, rejected, trendBonus, false))
         {
            double peakVolRatio = GetVolumeRatioAtShift(sym, rtMaxRSIShift, tf);
            if(peakVolRatio >= VolumeAutoRatio)
            {
               EmitAndCache(idx, sym, tf, tfStr, true, true,
                                      rtMaxRSIShift, priceAtMaxRSI, rtMaxRSI,
                                      timeAtMaxRSI, refPv, rejectScore, trendBonus,
                                      peakVolRatio, curRSI, lastSwingHigh,
                                      rtLines, rtCount, todayStartGMT7);
            }
         }
      }
   }

   // --- BULLISH REGULAR ---
   if(lowCount > 0)
   {
      double rtMinRSI = DBL_MAX, priceAtMinRSI = 0;
      datetime timeAtMinRSI = 0;
      int rtMinRSIShift = -1;

      for(int i = startRT; i >= minRegShift; i--)
      {
         double curR = GetRSI(arrSymTF[idx].rsiBuf, i);
         double curL = iLow(sym, tf, i);
         double range = iHigh(sym, tf, i) - curL;
         if(curR < 0 || curL <= 0 || range <= 0) continue;

         bool betterRSI = (curR < rtMinRSI - 0.000001);
         bool equalRSI  = (MathAbs(curR - rtMinRSI) <= 0.000001);
         if(betterRSI || (equalRSI && (curL < priceAtMinRSI ||
                                      (curL == priceAtMinRSI &&
                                       ExtTieScore(sym, tf, i, false) > ExtTieScore(sym, tf, rtMinRSIShift, false)))))
         {
            rtMinRSI = curR;
            priceAtMinRSI = curL;
            timeAtMinRSI = iTime(sym, tf, i);
            rtMinRSIShift = i;
         }
      }

      if(rtMinRSIShift >= 0 && rtMinRSI <= RTBuyMaxCurrentRSI &&
         !(EffConfirmOnClose() && iLow(sym, tf, 0) < priceAtMinRSI) &&    // nen dang chay da pha day => huy

         FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, false, true,
                        rtMinRSIShift, priceAtMinRSI, rtMinRSI,
                        lows, RT_RequireMonotonicMove, refPv))
      {
         double rejectScore = 0;
         bool rejected = IsRejection(idx, sym, tf, false, true, refPv.price,
                                     rtMinRSIShift, refPv.time, rejectScore);
         int trendBonus = 0;
         if(IsRTQualified(idx, sym, tf, false, true, rtMinRSIShift, priceAtMinRSI,
                          timeAtMinRSI, arrSymTF[idx].firedBullReg, refPv.price,
                          refPv.time, rejected, trendBonus, false))
         {
            double troughVolRatio = GetVolumeRatioAtShift(sym, rtMinRSIShift, tf);
            if(troughVolRatio >= VolumeAutoRatio)
            {
               EmitAndCache(idx, sym, tf, tfStr, false, true,
                                      rtMinRSIShift, priceAtMinRSI, rtMinRSI,
                                      timeAtMinRSI, refPv, rejectScore, trendBonus,
                                      troughVolRatio, curRSI, lastSwingHigh,
                                      rtLines, rtCount, todayStartGMT7);
            }
         }
      }
   }

   // --- HIDDEN REALTIME ---
   if(RT_EnableHidden)
   {
      int startHidRT = EffHiddenOnClose() ? MathMax(1, MS_SwingBars - 1) : MathMax(0, MS_SwingBars - 1);
      int minHidShift = EffHiddenOnClose() ? 1 : 0;

      // Hidden Bearish
      if(highCount > 0)
      {
         double rtMaxRSI = -DBL_MAX, priceAtMaxRSI = 0;
         datetime timeAtMaxRSI = 0;
         int rtMaxRSIShift = -1;
         for(int i = startHidRT; i >= minHidShift; i--)
         {
            double curR = GetRSI(arrSymTF[idx].rsiBuf, i);
            if(curR > rtMaxRSI) { rtMaxRSI = curR; priceAtMaxRSI = iHigh(sym, tf, i); timeAtMaxRSI = iTime(sym, tf, i); rtMaxRSIShift = i; }
         }

         if(rtMaxRSIShift >= 0 && priceAtMaxRSI > 0 &&
            rtMaxRSI >= HiddenSellMinCurrentRSI &&
            FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, true, false, rtMaxRSIShift, priceAtMaxRSI, rtMaxRSI, highs, false, refPv))
         {
            double rejectScore = 0;
            bool rejected = IsRejection(idx, sym, tf, true, false, refPv.price, rtMaxRSIShift, refPv.time, rejectScore);
            int trendBonus = 0;
            if(IsRTQualified(idx, sym, tf, true, false, rtMaxRSIShift, priceAtMaxRSI, timeAtMaxRSI, arrSymTF[idx].firedBearHid, refPv.price, refPv.time, rejected, trendBonus, true))
            {
               double peakVolRatio = GetVolumeRatioAtShift(sym, rtMaxRSIShift, tf);
               if(peakVolRatio >= VolumeAutoRatio)
               {
                  EmitAndCache(idx, sym, tf, tfStr, true, false, rtMaxRSIShift, priceAtMaxRSI,
                                         rtMaxRSI, timeAtMaxRSI, refPv, rejectScore, trendBonus,
                                         peakVolRatio, curRSI, lastSwingHigh, rtLines, rtCount, todayStartGMT7);
               }
            }
         }
      }

      // Hidden Bullish
      if(lowCount > 0)
      {
         double rtMinRSI = DBL_MAX, priceAtMinRSI = 0;
         datetime timeAtMinRSI = 0;
         int rtMinRSIShift = -1;
         for(int i = startHidRT; i >= minHidShift; i--)
         {
            double curR = GetRSI(arrSymTF[idx].rsiBuf, i);
            if(curR < rtMinRSI) { rtMinRSI = curR; priceAtMinRSI = iLow(sym, tf, i); timeAtMinRSI = iTime(sym, tf, i); rtMinRSIShift = i; }
         }

         if(rtMinRSIShift >= 0 && priceAtMinRSI > 0 &&
            rtMinRSI <= HiddenBuyMaxCurrentRSI &&
            FindDivergence(sym, tf, arrSymTF[idx].rsiBuf, false, false, rtMinRSIShift, priceAtMinRSI, rtMinRSI, lows, false, refPv))
         {
            double rejectScore = 0;
            bool rejected = IsRejection(idx, sym, tf, false, false, refPv.price, rtMinRSIShift, refPv.time, rejectScore);
            int trendBonus = 0;
            if(IsRTQualified(idx, sym, tf, false, false, rtMinRSIShift, priceAtMinRSI, timeAtMinRSI, arrSymTF[idx].firedBullHid, refPv.price, refPv.time, rejected, trendBonus, true))
            {
               double troughVolRatio = GetVolumeRatioAtShift(sym, rtMinRSIShift, tf);
               if(troughVolRatio >= VolumeAutoRatio)
               {
                  EmitAndCache(idx, sym, tf, tfStr, false, false, rtMinRSIShift, priceAtMinRSI,
                                         rtMinRSI, timeAtMinRSI, refPv, rejectScore, trendBonus,
                                         troughVolRatio, curRSI, lastSwingHigh, rtLines, rtCount, todayStartGMT7);
               }
            }
         }
      }
   }

   if(useGate && bar0 > 0) { arrSymTF[idx].cacheBar = bar0; arrSymTF[idx].cacheDay = dayG7; }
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
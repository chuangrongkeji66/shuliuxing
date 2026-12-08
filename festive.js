/**
 * festive.js —— 问候语 + 节日主题（v1.3）。全部可被远程参数 GC.greetings / GC.themes / GC.events 覆盖。
 * 时间一律按北京时间；调试器可设置预览日期与时刻（setDebugDate）。
 * 规则：问候气泡只显示在左上角头像卡片旁边（天空不出现文字）。
 */
const BJ = 8 * 3600e3;
let dbg = null;   // { y, mo, d, h } 调试预览
function setDebugDate(o) { dbg = o || null; }
function bjNow(now) {
  if (dbg) return { y: dbg.y, mo: dbg.mo, d: dbg.d, h: dbg.h == null ? 20 : dbg.h, key: dbg.y + '-' + pad(dbg.mo) + '-' + pad(dbg.d) };
  const t = new Date((now || Date.now()) + BJ);
  return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), h: t.getUTCHours() + t.getUTCMinutes() / 60, key: t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate()) };
}
function pad(n) { return (n < 10 ? '0' : '') + n; }
function md(x) { return pad(x.mo) + '-' + pad(x.d); }
function inRange(v, a, b) { return a <= b ? (v >= a && v <= b) : (v >= a || v <= b); }   // 'MM-DD' 或 'YYYY-MM-DD'，支持跨年

// ---- 时段问候（5 段，北京时间）----
const SLOTS = [
  { id: 'morning', from: 5, to: 11, lines: [
    '早上好，{name}，新的一天也要闪闪发光', '早安，{name}，{dog}陪你看晨星', '早上好，{name}，今天也是好天气', '早安，{name}，喝杯温水再出发吧',
    '早上好，{name}，{dog}已经在等你啦', '早安，{name}，愿你今天顺顺利利', '早上好，{name}，晨光正温柔' ] },
  { id: 'noon', from: 11, to: 14, lines: [
    '中午好，{name}，记得好好吃饭', '中午好，{name}，吃饱了才有力气', '午安，{name}，{dog}也饿啦', '中午好，{name}，午后小憩一下吧',
    '午安，{name}，愿你胃口好心情好', '中午好，{name}，{dog}陪你歇一会儿' ] },
  { id: 'afternoon', from: 14, to: 18, lines: [
    '下午好，{name}，歇一歇，看看星星吧', '下午好，{name}，伸个懒腰吧', '下午好，{name}，{dog}想和你玩一会儿', '下午好，{name}，喝口水休息一下',
    '下午好，{name}，辛苦啦，慢慢来', '下午好，{name}，{dog}在山顶吹风呢', '下午好，{name}，愿你轻松自在' ] },
  { id: 'evening', from: 18, to: 22, lines: [
    '晚上好，{name}，今晚的星星为你而亮', '晚上好，{name}，辛苦一天啦', '晚上好，{name}，{dog}陪你数流星', '晚上好，{name}，夜色正好',
    '晚上好，{name}，放松一下心情吧', '晚上好，{name}，{dog}说今晚星星多', '晚上好，{name}，愿你心里亮堂堂' ] },
  { id: 'night', from: 22, to: 5, lines: [
    '夜深了，{name}，许个愿早点休息哦', '夜深了，{name}，星星会守着你', '晚安，{name}，{dog}也困啦', '夜深了，{name}，放下手机睡个好觉',
    '晚安，{name}，明天的星星还在', '夜深了，{name}，{dog}陪你一起入梦', '晚安，{name}，愿你一夜好梦' ] }
];
// ---- 节日问候：替换当天的时段问候。日期表可远程改；农历节日的公历日期已按万年历核对（2026 年底、2027 年）----
const HOLIDAYS = [
  { id: 'newyear', name: '元旦', ranges: [['01-01', '01-01']], lines: [
    '元旦快乐，{name}，新年新气象', '新年好，{name}，愿你万事顺意', '元旦快乐，{name}，{dog}也来拜年啦', '新的一年，{name}要闪闪发光', '元旦快乐，{name}，和{dog}一起跨年' ] },
  { id: 'spring', name: '春节', ranges: [['2027-02-05', '2027-02-12']], lines: [   // 除夕 2027-02-05（腊月廿九）到 初七 2027-02-12
    '新春快乐，{name}，万事如意', '过年好，{name}，阖家团圆', '新年好，{name}，{dog}给你拜年啦', '春节快乐，{name}，好运连连', '新春快乐，{name}，和{dog}一起守岁', '过年好，{name}，愿你平安喜乐' ] },
  { id: 'lantern', name: '元宵', ranges: [['2027-02-20', '2027-02-20']], lines: [   // 正月十五
    '元宵快乐，{name}，团团圆圆', '元宵节快乐，{name}，月圆人圆', '元宵快乐，{name}，{dog}想吃汤圆', '元宵快乐，{name}，灯火正暖' ] },
  { id: 'valentine', name: '情人节', ranges: [['02-14', '02-14']], lines: [
    '情人节快乐，{name}，被爱包围', '{name}，愿你温柔被爱', '情人节快乐，{name}，{dog}最爱你', '{name}，今天的星星格外甜' ] },
  { id: 'qixi', name: '七夕', ranges: [['2027-08-08', '2027-08-08']], lines: [   // 农历七月初七
    '七夕快乐，{name}，愿有人懂你', '七夕快乐，{name}，鹊桥上星光满', '七夕快乐，{name}，{dog}陪你看银河', '{name}，七夕的星星为你闪烁' ] },
  { id: 'midautumn', name: '中秋', ranges: [['2027-09-15', '2027-09-15']], lines: [   // 农历八月十五
    '中秋快乐，{name}，月圆人团圆', '中秋快乐，{name}，记得吃月饼', '中秋快乐，{name}，{dog}陪你赏月', '中秋快乐，{name}，愿你所念皆安', '中秋快乐，{name}，和{dog}一起看月亮' ] },
  { id: 'national', name: '国庆', ranges: [['10-01', '10-07']], lines: [
    '国庆快乐，{name}，假期愉快', '国庆快乐，{name}，出门注意安全', '国庆快乐，{name}，{dog}也放假啦', '国庆快乐，{name}，好好休息一下', '国庆快乐，{name}，和{dog}一起看星星' ] },
  { id: 'xmaseve', name: '平安夜', ranges: [['12-24', '12-24']], lines: [
    '平安夜快乐，{name}，平平安安', '平安夜，{name}，愿你温暖安心', '平安夜快乐，{name}，{dog}戴好围巾啦', '平安夜，{name}，星星为你守夜' ] },
  { id: 'xmas', name: '圣诞节', ranges: [['12-25', '12-25']], lines: [
    '圣诞快乐，{name}，送你一个圣诞心愿', '圣诞快乐，{name}，今天可以免费许愿哦', '圣诞快乐，{name}，{dog}给你送礼物啦', '圣诞快乐，{name}，愿你心想事成', '圣诞快乐，{name}，和{dog}一起许个愿' ] }
];
// ---- 节日主题（画面装饰）：按日期启用，可远程改；以后加春节等只需加一项 ----
const THEMES = [
  { id: 'christmas', ranges: [['12-20', '12-26']], hat: 'santa', dogWear: 'scarf', lights: true, tree: true, snow: true,
    meteorHues: [[255, 236, 196], [255, 214, 160], [255, 198, 186], [255, 246, 220]] }
];
// ---- 节日赠送许愿机会（如圣诞心愿）----
const EVENTS = [
  { id: 'xmas', name: '圣诞心愿', type: 'giftWish', dates: ['12-25'], pool: 'xmas', pickDate: '12-26', prize: '奖品待定', cap: 0 }
];

function hit(ranges, now) { return (ranges || []).some(r => (r[0].length > 5 ? inRange(now.key, r[0], r[1]) : inRange(md(now), r[0], r[1]))); }
function holidayOf(cfg, now) { now = now || bjNow(); return ((cfg && cfg.holidays) || HOLIDAYS).find(x => hit(x.ranges, now)) || null; }
function slotOf(cfg, now) { now = now || bjNow(); const h = now.h; return ((cfg && cfg.slots) || SLOTS).find(s => (s.from <= s.to ? (h >= s.from && h < s.to) : (h >= s.from || h < s.to))) || SLOTS[0]; }
function themeOf(list, now) { now = now || bjNow(); return (list || THEMES).find(x => hit(x.ranges, now)) || null; }
function eventOf(list, now) { now = now || bjNow(); return (list || EVENTS).find(e => (e.dates || []).some(d => d.length > 5 ? d === now.key : d === md(now))) || null; }
// 问候语：节日优先；同一句不连续出现两次
function greeting(cfg, name, dog, last, rnd, now) {
  now = now || bjNow(); const hol = holidayOf(cfg, now), slot = slotOf(cfg, now), lines = (hol || slot).lines;
  const r = rnd || Math.random; let i = Math.floor(r() * lines.length);
  if (lines.length > 1 && lines[i] === last) i = (i + 1) % lines.length;
  const raw = lines[i];
  return { key: hol ? 'h:' + hol.id : 's:' + slot.id, raw, text: raw.replace(/\{name\}/g, name || '朋友').replace(/\{dog\}/g, dog || '狗狗') };
}
function lineLen(s) { return Array.from(s.replace(/\{name\}/g, '').replace(/\{dog\}/g, '')).length; }
module.exports = { SLOTS, HOLIDAYS, THEMES, EVENTS, bjNow, setDebugDate, holidayOf, slotOf, themeOf, eventOf, greeting, lineLen, md };

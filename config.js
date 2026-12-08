/**
 * 全局配置
 * CLOUD_ENV 为空 => 离线模式：使用 merchants.js 的示例数据 + 本地存储（原型默认）。
 * 填入云开发环境 ID（并换成正式 appid）后 => 走 cloudfunctions/ 里的云函数。
 */
module.exports = {
  CLOUD_ENV: '',            // 例如 'meteor-prod-1gxxxx'
  QR_PREFIX: 'MTGAME:',     // 二维码内容前缀；商家扫码端据此解析券码
  // 背景音乐：包内只带夜晚曲（bgm_night.mp3），其余 4 首（早晨/白天/傍晚/流星雨）从这里下载并缓存到本地；
  // 例如云存储/CDN 地址 'https://xxx.tcb.qcloud.la/audio_remote/'（末尾带 /）。留空 = 只用包内曲目。H5 预览固定从网站 audio_remote/ 读取。
  AUDIO_REMOTE_BASE: '',
  // 审核提醒（订阅消息）：管理员 openid 与模板 ID 实际在云函数环境变量 ADMIN_OPENIDS / TEMPLATE_ID 配置；
  // 这里的 TEMPLATE_ID 仅用于管理员在审核页点「接收审核提醒」时调用 wx.requestSubscribeMessage 授权。
  ADMIN_NOTIFY: { TEMPLATE_ID: '', batchMin: 30 },
  // 流星雨活动（注意：与分享无关，不设任何分享奖励，避免违反微信「诱导分享」规定）
  SHOWER: {
    durationSec: 10,                 // 每次流星雨持续时间
    randomIntervalSec: [150, 280],   // 平时：每隔多久随机来一场
    dailyWindow: { startHour: 20, endHour: 21, tzOffsetHours: 8 }, // 每日「流星雨时间」（默认北京时间 20:00–21:00）
    dailyIntervalSec: [40, 80]       // 窗口期内更频繁
  },
  // 优惠券流星出现概率（每颗流星是券的概率；pity=连续多少颗普通流星后必出一颗，防止太久没有）
  COUPON_RATE: {
    normal: { p: 1 / 15, pity: 26 },
    dailyWindow: { p: 1 / 6, pity: 10 }   // 每日「流星雨时间」窗口内券流星更频繁
  },
  // ---------------- 精准投放 / 个人信息 ----------------
  AGE_RANGES: ['18以下', '18-24', '25-34', '35-44', '45+'],   // 年龄段：必填
  GENDERS: ['男', '女', '不透露'],                              // 性别：选填
  // 兴趣标签由 categories.js 里每个行业的 interests 自动生成（新增行业 = 新增标签，无需改代码）
  get INTERESTS() { return [].concat.apply([], require('./categories.js').map(c => c.interests || [])); },
  TZ_OFFSET_HOURS: 8,          // 分时段投放一律按北京时间
  // 广告法合规：酒类等广告的禁用词（商家录入/审核时自动检查；命中则不得通过）
  AD_RULES: {
    alcoholBanned: ['畅饮', '干杯', '不醉不归', '喝一杯', '来一杯', '千杯', '豪饮', '买醉', '酒后', '解压', '助兴', '提神', '养生', '酒量', '灌', '喝酒', '饮酒', '痛饮', '开怀'],
    commonBanned: ['最', '第一', '国家级', '唯一', '100%', '治愈', '包治']   // 《广告法》极限用语示例，仅作自查
  },
  TARGETING: {
    defaultRadiusKm: 5,        // 平台默认「附近商家」半径；每个商家可在商家后台单独设置 radiusKm（2/5/10km 对应不同月费档位）
    interestBoost: 1.5,        // 兴趣标签命中时的权重加成（乘数 = 1 + interestBoost × 命中比例）
    behaviorBoost: 2.0,        // 行为偏好（点过/用过某类券）的最大加成
    unknownAgeAsMinor: true,   // 未成年人保护：年龄未知（拒绝隐私授权/未填写）按未成年人处理，不发 adultOnly 券
    useLocation: true          // 是否启用「附近商家」（还需玩家同意并授权模糊定位；拒绝则不按距离过滤）
  },
  // 狗狗：三个品种（背影坐姿），默认柴犬；名字 1–8 个字，和昵称一样走内容安全检查
  DOG_BREEDS: [
    { id: 'shiba', name: '柴犬', defaultName: '小柴' },
    { id: 'corgi', name: '柯基', defaultName: '短腿' },
    { id: 'husky', name: '哈士奇', defaultName: '二哈' }
  ],
  DOG_HELPER: { intervalSec: [30, 60], enabled: true },   // 每 30–60 秒（活跃游戏时间）狗狗跳起来接住一颗低空普通流星 +1；从不接券流星
  // 许愿墙 + 每月随机挑选幸运儿（v1.2；开奖日在 gameconfig.js draw 远程配置）
  WISH: {
    publicDefault: true,          // 「公开到许愿墙」默认勾选，玩家可取消
    prizeNote: '免单券由创融科技出资，非现金、不可提现',
    maxTapPerSec: 8,              // 防作弊：每秒超过 8 次的点击不计数
    organizer: '创融科技'
  },
  PRIVACY_VERSION: 1,          // 隐私文案版本；升级后会重新征求同意
  // 昵称本地敏感词（仅作第一道过滤；正式检测由云函数 checkText 调用 security.msgSecCheck 完成）
  BAD_WORDS: ['客服', '官方', '管理员', '微信', '傻逼', '操你', '妈的'],
  SHARE_TITLE: '一起来数流星',
  SHARE_IMAGE: 'images/share_card.png',   // 5:4 分享卡片（500x400）
  VERSION: '0.1.0-prototype'
};

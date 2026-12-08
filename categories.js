/**
 * 商家行业配置（纯数据）——以后新增行业只改这个文件（或后台 categories 集合），不改任何代码。
 * ------------------------------------------------------------
 * 每个行业：
 *   id         唯一标识（商家 category 字段引用它）
 *   name       展示名（券根、券详情、背包里显示）
 *   icon       券面图标，20 单位坐标系（-20..20，原点在中心）的小型矢量描述，字符串数组，每项一条笔画：
 *                M x y / L x y / Q cx cy x y / Z   画线（描边）；O x y r 描边圆；F x y r 实心圆点
 *   color/color2 主色/副色（商家可在自己的资料里覆盖）
 *   style      { radius: 券面圆角(大/中/小), dash: 虚线描边?, pattern: 'dots'|'stripes'|'bands' 券根底纹 }
 *   interests  玩家「兴趣标签」里映射到本行业的标签（新增行业时它们会自动出现在资料页）
 *   adultOnly  行业默认「仅限成年人」。true 时该行业所有券都不发给未成年人/年龄未知玩家，商家不能关闭
 *   notice     券面必须带的合规提示（如酒类：未成年人禁止饮酒 · 过度饮酒有害健康）
 *   openHours  可选，硬性营业时段 [[起,止]]（北京时间，起>止表示跨午夜）。不在时段内该行业的券不投放（如洗车只在白天）
 *   windows    默认「分时段加权」：[{hours:[起,止], days:'all'|'weekday'|'weekend', boost:加成}]
 *              命中的窗口加成相加：权重乘数 = 1 + Σboost；没命中则乘数 1（不排除，只是不加权）
 * 商家资料里可以用自己的 windows / hours 覆盖行业默认；券也可以带自己的 hours（如早餐券只在早上有效）。
 * 时间一律按北京时间（UTC+8）。
 */
module.exports = [
  { id: 'milktea', name: '奶茶店', color: '#ff8fb1', color2: '#ffd6e2', adultOnly: false,
    icon: ['M-11 -8 L11 -8', 'M-9 -8 L-6 16 L6 16 L9 -8', 'M2 -8 L7 -19', 'F-3 12 2.1', 'F2.5 12.5 2.1', 'F-0.5 8 2.1', 'F4 8.5 2.1'],
    style: { radius: 34, dash: false, pattern: 'dots' }, interests: ['奶茶'],
    windows: [{ hours: [11, 14], boost: 1.0 }, { hours: [14, 17], boost: 1.5 }, { hours: [17, 21], boost: 1.0 }] },
  { id: 'coffee', name: '咖啡店', color: '#8b5a3c', color2: '#e3c3a3', adultOnly: false,
    icon: ['M-11 -3 L-9 11 Q-8 14 -4 14 L4 14 Q8 14 9 11 L11 -3 Z', 'M11 0 Q17 0 16 6 Q15 9 10 9', 'M-14 18 L14 18', 'M-5 -8 Q-2 -11 -5 -14 Q-8 -17 -5 -20', 'M1 -8 Q4 -11 1 -14 Q-2 -17 1 -20', 'M7 -8 Q10 -11 7 -14 Q4 -17 7 -20'],
    style: { radius: 14, dash: true, pattern: 'stripes' }, interests: ['咖啡'],
    windows: [{ hours: [6, 10], boost: 1.5 }, { hours: [14, 17], boost: 1.2 }] },
  { id: 'restaurant', name: '餐馆', color: '#ff7a45', color2: '#ffcf9e', adultOnly: false,
    icon: ['M-15 3 L15 3 Q15 18 0 18 Q-15 18 -15 3 Z', 'M-4 -17 L5 1', 'M2 -18 L9 0', 'M-9 -4 Q-6 -8 -9 -12'],
    style: { radius: 22, dash: false, pattern: 'bands' }, interests: ['火锅', '快餐', '西餐', '日料'],
    windows: [{ hours: [11, 14], boost: 1.5 }, { hours: [17, 21], boost: 1.5 }] },
  { id: 'breakfast', name: '早餐', color: '#f2a93b', color2: '#ffe7b0', adultOnly: false,
    icon: ['M-12 16 L-12 0 Q-17 0 -17 -6 Q-17 -14 -8 -14 L8 -14 Q17 -14 17 -6 Q17 0 12 0 L12 16 Z', 'M-5 6 L5 6'],
    style: { radius: 22, dash: false, pattern: 'bands' }, interests: ['早餐'],
    openHours: [[5, 11]], windows: [{ hours: [6, 10], boost: 2.5 }] },
  { id: 'dessert', name: '甜品店', color: '#e86aa6', color2: '#ffd1e6', adultOnly: false,
    icon: ['M-9 0 L0 18 L9 0 Z', 'O0 -7 10', 'F-3 -9 1.6', 'F3 -5 1.6'],
    style: { radius: 30, dash: false, pattern: 'dots' }, interests: ['甜品'],
    windows: [{ hours: [14, 17], boost: 1.5 }, { hours: [19, 22], boost: 0.8 }] },
  { id: 'bbq', name: '烧烤夜宵', color: '#d9482b', color2: '#ffc2a8', adultOnly: false,
    icon: ['M-15 15 L15 -15', 'F-7 7 4', 'F0 0 4', 'F7 -7 4', 'M-13 -8 Q-10 -13 -7 -8'],
    style: { radius: 16, dash: false, pattern: 'bands' }, interests: ['烧烤', '夜宵'],
    windows: [{ hours: [17, 21], boost: 0.8 }, { hours: [21, 2], boost: 2.0 }] },
  // 小酒吧：行业默认 adultOnly（未成年人永远收不到）；券面不出现任何饮酒形象，图标用月亮+星光；必须带合规提示
  { id: 'bar', name: '小酒吧', color: '#5b4bd6', color2: '#cfc8ff', adultOnly: true,
    notice: '未成年人禁止饮酒 · 过度饮酒有害健康',
    icon: ['M6 -16 Q-12 -14 -12 2 Q-12 16 4 17 Q-6 8 6 -16 Z', 'M13 -12 L13 -4', 'M9 -8 L17 -8', 'F14 8 1.8'],
    style: { radius: 18, dash: true, pattern: 'stripes' }, interests: ['小酒吧'],
    windows: [{ hours: [19, 2], boost: 2.0 }] },
  { id: 'ktv', name: 'KTV', color: '#c13cc9', color2: '#f2c4f5', adultOnly: false,
    icon: ['O-4 -6 7', 'M1 -1 L10 12', 'F10 -12 3', 'M13 -12 L13 -22', 'M-4 -13 Q-9 -6 -4 1'],
    style: { radius: 26, dash: false, pattern: 'dots' }, interests: ['KTV'],
    windows: [{ hours: [18, 2], boost: 1.5 }, { hours: [12, 18], days: 'weekend', boost: 1.5 }] },
  { id: 'cinema', name: '电影院', color: '#3a63d6', color2: '#bcd0ff', adultOnly: false,
    icon: ['M-16 -10 L16 -10 L16 14 L-16 14 Z', 'M-9 -10 L-9 14', 'M9 -10 L9 14', 'M-3 -3 L5 2 L-3 7 Z', 'F-13 -5 1.3', 'F-13 3 1.3', 'F13 -5 1.3', 'F13 3 1.3'],
    style: { radius: 12, dash: false, pattern: 'bands' }, interests: ['电影'],
    windows: [{ hours: [18, 23], boost: 1.5 }, { hours: [10, 18], days: 'weekend', boost: 1.5 }] },
  { id: 'carwash', name: '洗车', color: '#1fa2c9', color2: '#bdeefa', adultOnly: false,
    icon: ['M-16 6 L-12 -4 Q-10 -8 -5 -8 L5 -8 Q10 -8 12 -4 L16 6 L16 12 L-16 12 Z', 'O-9 12 3.5', 'O9 12 3.5', 'F-8 -15 2', 'F0 -18 2', 'F8 -15 2'],
    style: { radius: 16, dash: false, pattern: 'stripes' }, interests: ['洗车'],
    openHours: [[8, 19]], windows: [{ hours: [9, 17], boost: 1.5 }, { hours: [9, 18], days: 'weekend', boost: 0.5 }] },
  { id: 'beauty', name: '美发美甲', color: '#d16fbf', color2: '#f7d3f0', adultOnly: false,
    icon: ['O-7 9 4.5', 'O7 9 4.5', 'M-5 5 L8 -17', 'M5 5 L-8 -17'],
    style: { radius: 28, dash: false, pattern: 'dots' }, interests: ['美发美甲'],
    windows: [{ hours: [10, 20], boost: 0.8 }, { hours: [10, 20], days: 'weekend', boost: 0.7 }] },
  { id: 'gym', name: '健身', color: '#2fa36b', color2: '#c4f0d9', adultOnly: false,
    icon: ['M-10 -9 L-10 9', 'M10 -9 L10 9', 'M-16 -4 L-16 4', 'M16 -4 L16 4', 'M-10 0 L10 0'],
    style: { radius: 14, dash: false, pattern: 'stripes' }, interests: ['健身'],
    windows: [{ hours: [6, 9], boost: 1.0 }, { hours: [17, 21], boost: 1.5 }] }
];

import { createHash } from "node:crypto";
import { PlanBrief } from "@/contracts/asset-plan";

export const baseline = "131c44e9c263d13fe3685a92be929dc3e34ae625";
const subjects = {
  S: ["闭合蓝木箱，正面铜锁与两条金属箍", "透明圆腹玻璃药瓶，紫色液面低于软木塞", "黄铜提灯，拱形提手中空，灯芯暖黄"],
  P: ["三块同形矿石，晶簇分别为红蓝绿", "四级同轮廓圆盾，金属边饰逐级增加", "木柄斧、镐、锤各一件，柄长与颜色相同"],
  A: ["骑士向东南西北四向行走循环，红羽与盾牌始终保留", "橙狐向右奔跑循环，白尾尖可见且有腾空相", "法师向右举杖施法一次，杖尖由暗变亮，动作停在高点"],
  T: ["草地与泥土过渡，包含内角与外角", "岩岸与蓝色水面过渡，浅色浪边沿岸延续", "雪地上的石板路，直路与十字路口宽度一致"],
  I: ["背包按钮正常、悬停、禁用三态，包扣位置固定", "红心空、半满、全满三态，同一白色外框", "可平铺延伸的木质方框，四角铜钉，中心透明"],
  V: ["皮质旅行箱，正面双扣，顶部有提手", "黄铜油灯，提梁中空，灯罩为琥珀色", "蓝釉陶罐，开口，左右各一个环耳"],
  W: ["钢制长剑，金色横护手，棕色握柄", "木制弯弓，两端用直弦相连，弓身与弦之间留空", "双刃战斧，两侧银刃相对，木柄缠黑带"],
  F: ["分叉松树，棕色树干与分层绿冠", "陶盆向日葵，黄花瓣环绕深色花盘，两侧绿叶", "红伞蘑菇，白色斑点，绿藤绕过菌柄前后"],
  B: ["青色坡顶面包房，入口条纹雨棚，背坡烟囱", "石砌钟楼，底层拱门前后贯通，上方金色钟面", "两层木屋，二层正面外挑阳台带栏杆，侧面有窗"],
  C: ["银甲骑士，红羽头盔，左臂圆盾", "蓝袍法师，背后紫披风，右手握杖", "棕帽商人，背后方包，左腰挂钱袋"],
} as const;

const format: Record<keyof typeof subjects, string> = {
  S: "32×32 单件静态透明底",
  P: "每件 32×32，成套独立素材，同光向同尺度",
  A: "角色动画，逐帧保持身份与脚底参照",
  T: "可无缝拼接的自动地形瓦片组",
  I: "游戏界面素材，原尺寸边缘清晰",
  V: "单件静态体素道具", W: "单件静态体素武器", F: "单株静态体素植物",
  B: "单栋静态体素建筑", C: "单个静态体素角色",
};

const groups = Object.keys(subjects) as (keyof typeof subjects)[];
export const open = groups.flatMap(group => subjects[group].map((required, i) => {
  const large = group === "B" || group === "C";
  const voxel = large ? { grid: 48, cellPx: 128 } :
    "VWF".includes(group) ? { grid: 32, cellPx: 64 } : undefined;
  const brief = PlanBrief.parse({
    prompt: `像素风，${format[group]}。${required}。${voxel ? "八方向可读，保持同一模型。" : ""}`,
    locale: "zh-CN", productionMode: "agent", ...(voxel && { voxel }),
  });
  return {
    id: group + "0" + (i+1), brief, required,
    preserve: "主体数量、指定色材、相对位置、动作与状态，不得以标注文字替代造型",
    flexible: "未指定的色阶、纹理及装饰", reference: "none",
  };
}));
export const reserved = groups.map(group => group + "04");
export const openDigest = createHash("sha256").update(JSON.stringify({ baseline, open, reserved })).digest("hex");

if (import.meta.main) console.log(JSON.stringify({ baseline, openDigest, open, reserved }, null, 2));

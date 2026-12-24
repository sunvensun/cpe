# 大学物理虚拟仿真实验

**29 个能在浏览器里做完的大学物理实验。** three.js 实时三维、零构建、零后端，
双击一个 HTML 文件就能跑，也可以直接部署成静态站点。

> **在线版**：<https://aphysics.cn/cpe/> —— 首页是实验索引，点进去就能做

| **塞曼效应 · 法布里–珀罗** | **液晶电光效应** |
|:---:|:---:|
| ![塞曼效应 · 法布里–珀罗](docs/shot-zeeman.png) | ![液晶电光效应](docs/shot-lcd.png) |
| **核磁共振 · 连续波与自旋回波** | **光磁共振 · 光抽运** |
| ![核磁共振 · 连续波与自旋回波](docs/shot-nmr.png) | ![光磁共振 · 光抽运](docs/shot-omr.png) |
| **偏振光的研究** | **弦音振动的研究** |
| ![偏振光的研究](docs/shot-polarization.png) | ![弦音振动的研究](docs/shot-string-vibration.png) |
| **声速的测量** | **迈克尔逊干涉仪** |
| ![声速的测量](docs/shot-sound-speed.png) | ![迈克尔逊干涉仪](docs/shot-michelson.png) |
| **牛顿环 · 等厚干涉** | **分光仪的调整及三棱镜顶角的测量** |
| ![牛顿环 · 等厚干涉](docs/shot-newton.png) | ![分光仪的调整及三棱镜顶角的测量](docs/shot-spec.png) |
| **夫兰克—赫兹实验** | **光电效应法测普朗克常量** |
| ![夫兰克—赫兹实验](docs/shot-fh.png) | ![光电效应法测普朗克常量](docs/shot-photoelectric.png) |
| **金属钨的逸出功** | **密立根油滴实验** |
| ![金属钨的逸出功](docs/shot-workfunc.png) | ![密立根油滴实验](docs/shot-millikan.png) |
| **亥姆霍兹线圈磁场的测量** | **拉伸法测金属丝的杨氏模量** |
| ![亥姆霍兹线圈磁场的测量](docs/shot-helmholtz.png) | ![拉伸法测金属丝的杨氏模量](docs/shot-youngs.png) |
| **用冷却法测金属的比热容** | **波尔共振的研究** |
| ![用冷却法测金属的比热容](docs/shot-specific-heat.png) | ![波尔共振的研究](docs/shot-bohr.png) |
| **扭摆法测转动惯量** | **复摆的研究** |
| ![扭摆法测转动惯量](docs/shot-torsion.png) | ![复摆的研究](docs/shot-fubai.png) |
| **液体表面张力系数的测量** | **电表的改装与校准** |
| ![液体表面张力系数的测量](docs/shot-surface-tension.png) | ![电表的改装与校准](docs/shot-meter.png) |
| **长度测量** | **太阳能电池特性实验** |
| ![长度测量](docs/shot-length.png) | ![太阳能电池特性实验](docs/shot-solar-cell.png) |
| **多普勒效应的研究与应用** | **单臂电桥测负温度系数热敏电阻的温度特性研究** |
| ![多普勒效应的研究与应用](docs/shot-doppler.png) | ![单臂电桥测负温度系数热敏电阻的温度特性研究](docs/shot-thermistor.png) |

---

## 一、这些实验有什么不一样

- **真的能"读数"**。不是播动画：仪器有分度值、回程差、瞄准误差，读数会抖；
  数据处理按教材公式走，结果与理论值的偏差是可解释的（比如塞曼效应实测 `M₂g₂−M₁g₁`
  = 0.4975 / 2.0034 / 1.4920 / 1.0016，理论 0.5 / 2.0 / 1.5 / 1.0）。
- **零构建**。没有 Vite、没有 esbuild、没有 `npm install`。源码是原生 ES Module，
  three.js 以 `vendor/` 本地文件 + `importmap` 引入，`serve.mjs` 是一个 40 行的零依赖静态服务器。
- **离线可用**。每个实验都附一个 `offline.html`：把 JS/CSS 全部内联成单文件，
  拷到 U 盘、发给学生、断网机房双击就能打开。
- **深浅双主题**。深色是实验室仪器风，浅色用于投影和打印；3D 场景、图表、面板各有配色令牌。
- **一目录一实验**。每个目录都能单独拷走部署，互不依赖。

## 二、实验一览

| 目录 | 实验 | 主要内容 |
|---|---|---|
| [`bohr/`](bohr/) | 波尔共振的研究 | φ300 摆轮 + 蜗卷弹簧 + 阻尼线圈 + 偏心轮驱动；自由振动测 β₀、阻尼作 β–I 抛物线、扫频作幅频/相频、拍频看双峰 |
| [`doppler/`](doppler/) | 多普勒效应的研究与应用 | 反射式多普勒超声综合实验仪（f₀ = 40 kHz）：电机经丝杠牵引小车（铝反射板 + 1.2 cm 挡光片）沿 68 cm 导轨运动，三个槽型光电门（左右限位 + 中间测速）；01 测声速（7 档转速 20 %~80 % × 靠近 / 远离各 6 次 = 84 趟，以 k（k′）为横轴、v 为纵轴拟合直线，斜率即声速 u，实测 344.6 m/s 与同温度理论值 344.54 m/s 差约 0.03 %，R² ≈ 1）；02 超声测速（只用实验一的 u 与频差：v = k·u，与光电门速度差约 0.2 %）；03 绘制匀速 / 匀加速的 v–t 曲线（只观察，不记数据） |
| [`fubai/`](fubai/) | 复摆的研究 | 带孔摆杆挂在三角形刀口上，改变悬点距重心 h（±2~±28 cm 刻度）测周期 T；T–h 曲线（U 形、最低点 h = R_G）、T²h–h² 直线拟合求 g 与 R_G；用共轭性（L = h₁ + h₂）再求 g。实测 g = 9.799 m/s²、R_G = 0.1732 m、r² = 1.0000 |
| [`franck-hertz/`](franck-hertz/) | 夫兰克—赫兹实验 | 氩管的 I–U 曲线、6 个峰谷，逐差法测第一激发电位；改灯丝/拒斥电压看峰高与谷深 |
| [`helmholtz/`](helmholtz/) | 亥姆霍兹线圈磁场的测量 | 霍尔探头逐点测绘轴线与径向磁场，验证叠加原理与匀强区 |
| [`lcd/`](lcd/) | 液晶电光效应综合实验 | T–V 曲线、阈值/关断电压、视角特性、10×10 点阵显示 |
| [`length-measurement/`](length-measurement/) | 长度测量 | 米尺（1 mm，估读 0.1 mm）、游标卡尺（50 分度 0.02 mm，不估读）、螺旋测微器（0.5 mm/50 格 = 0.01 mm，估读 0.001 mm）；放大刻线窗练读数，提交时按有效数字判题，误差对比三种量具的精度 |
| [`meter/`](meter/) | 电表的改装与校准 | 替代法测表头内阻；改装成电流表/电压表/欧姆表并逐点校准 |
| [`michelson/`](michelson/) | 迈克尔逊干涉仪 | 调出等倾圆环，数环测波长差，观察白光彩色条纹 |
| [`newton-rings/`](newton-rings/) | 牛顿环 · 等厚干涉 | 读数显微镜压左右切线测环径，`D² = 4λRk + b` 求曲率半径 |
| [`nmr/`](nmr/) | 核磁共振 · 连续波与自旋回波 | 扫频找共振；场不均匀主导线宽，必须靠回波测 T₂* |
| [`nmr-textbook/`](nmr-textbook/) | 核磁共振 · 扫场法 | 50 Hz 正弦扫场，Y-T 双峰判据，测扫场幅度与线宽 |
| [`omr/`](omr/) | 光磁共振 · 光抽运 | 地磁补偿、磁共振信号、扫电流拟合 g 因子 |
| [`omr-reverse/`](omr-reverse/) | 光磁共振 · 正反场法 | 三角波扫场，87/85 双峰，两张表分别求 g_F 与水平场 |
| [`photoelectric/`](photoelectric/) | 光电效应法测量普朗克常量 | 五条汞灯谱线（365~577 nm）+ 滤光片；找 I–U 曲线拐点定截止电压，U<sub>S</sub>–ν 直线斜率求 h；三条伏安特性曲线 |
| [`millikan/`](millikan/) | 密立根油滴实验 | MOD-9G 油滴盒 + 显微镜 + 分划板监视器；平衡电压 + 匀速下落时间 → q；q/e 取整逆向验证基本电荷 e |
| [`polarization/`](polarization/) | 偏振光的研究 | 马吕斯定律、布儒斯特角测折射率、椭圆偏振与圆偏振 |
| [`solar-cell/`](solar-cell/) | 太阳能电池特性实验 | ZKY-SAC-I 实验台：卤钨灯 + 光具座（15~50 cm，平方反比）+ 单晶硅 / 多晶硅 / 非晶硅三块组件（4 结串联）+ 实验主机（电流表 2 / 200 mA、电压表 2 / 20 V、光强表 200 / 2000 W/m²，量程与测量转换可切）+ 可变负载箱（四位拨盘 0~9999 Ω）；01 暗伏安（50 Ω 保护电阻，正向 0~3.0 V × 11 点 + 反向 −1~−7 V × 7 点，记录电池端电压，拟合 R<sub>sh</sub> ≈ 30 kΩ）；02 光强关系（8 个距离的 P、V<sub>oc</sub>、I<sub>sc</sub>，I<sub>sc</sub>–P 斜率 0.09502 mA/(W·m²)、R² = 0.99999，V<sub>oc</sub>–ln P 斜率 0.1451 V ≈ a）；03 输出特性（32 个负载点，单晶硅 P<sub>max</sub> 36.84 mW、V<sub>mp</sub> 1.919 V、I<sub>mp</sub> 19.2 mA、R<sub>mp</sub> 100 Ω、FF 0.725、η 6.37 %）；04 三种组件对比（多晶硅 5.17 %、非晶硅 3.85 %） |
| [`sound-speed/`](sound-speed/) | 声速的测量 | 驻波法（共振干涉）与相位法，双踪示波器配合 |
| [`spectrometer-textbook/`](spectrometer-textbook/) | 分光仪的调整及三棱镜顶角的测量 | 双游标四读数；平行光法 / 自准法；`A = Ā ± σ` |
| [`string-vibration/`](string-vibration/) | 弦音振动的研究 | 弦长、张力、线密度如何决定驻波与音高（可听） |
| [`surface-tension/`](surface-tension/) | 液体表面张力系数的测量 | 拉脱法，吊环薄壁圆筒，`F = αL` |
| [`thermistor/`](thermistor/) | 单臂电桥测负温度系数热敏电阻的温度特性研究 | QJ24 直流电阻电桥 + DHT-2 热学实验仪（0.50 A 控温、到温自动断开 0.000 A；加热开关左右拨动，左开右关）+ 恒温加热炉与测试架；室温 + 30.0…100.0 ℃ 每 5 ℃ 一点共 16 点（热敏电阻 20 ℃ ≈ 4.0 kΩ、100 ℃ ≈ 0.20 kΩ，R₂₅ = 3.2 kΩ、B = 4100 K）：估阻置位、调零、×1→×8 调平衡（先 B 后 G、读数 4 位有效）读 R<sub>T</sub>；作 R<sub>T</sub>–t 曲线与 ln R<sub>T</sub>–10³/T 直线，拟合 B ≈ 4100 K、A ≈ 0.003412 Ω、R² = 1.000000，α(22 ℃) ≈ −4.707 %/K |
| [`torsion-pendulum/`](torsion-pendulum/) | 扭摆法测转动惯量 | 涡卷弹簧扭摆，标定 K 后测圆盘/圆柱/圆筒/球的 I；两滑块 T²–x² 验证平行轴定理 |
| [`work-function/`](work-function/) | 金属钨的逸出功 | 理想二极管热电子发射，5 个温度 × 6 个阳极电压；里查逊直线法求逸出功 4.54 eV |
| [`zeeman/`](zeeman/) | 塞曼效应 · 法布里–珀罗 | 9 条谱线的分裂与偏振，自由光谱范围，测电子荷质比 |
| [`zeeman-textbook/`](zeeman-textbook/) | 塞曼效应 · 测微目镜法 | 永磁铁 1.042 T；压左右切线，21 圈 42 个读数；自动演算 |
| [`youngs-modulus/`](youngs-modulus/) | 拉伸法测金属丝的杨氏模量 | 光杠杆（三足支架 + 45° 镜，望远镜摆在仪器正前方）放大微小伸长；俯仰 ±3 mm 调到 +0.0 mm 才解锁调焦手轮（默认 50 %）、加/减力各 8 点（砝码放上后读数抖 1.5 s 才稳、零点每次装夹在 8~12.5 mm 间随机）、逐差法 + 曲线拟合校核；`E = 8mgLH/(π d²DΔx̄)`，实测 202.4 GPa（误差 1.19 %） |
| [`specific-heat/`](specific-heat/) | 用冷却法测金属的比热容 | 加热仪（手轮升降）+ 防风筒 + 铜-康铜热电偶（冷端 0 ℃ 冰水）+ 数字测试仪；样品台上默认只有热电偶针，放入 φ18×37 同体积样品（铜标准 84.12 g / 铁 73.85 / 铝 25.43）后加热到设定温度（120~140 ℃ 可调，默认 140 ℃），测热电势 4.20 → 4.00 mV 的 Δt（按「次数 × 样品」记成一张表），各 6 次，E–t 曲线随冷却逐点生长；`C_x = C_Cu·(M_Cu/M_x)·(Δt_x/Δt_Cu)`，实测铁 458、铝 968 J/(kg·K) |

## 三、快速开始

三种方式，按场景选：

| 方式 | 适用场景 | 怎么做 |
|---|---|---|
| **双击 `index-offline.html`** | 一次分发整套实验（断网机房、U 盘） | 双击仓库根目录的 `index-offline.html`，卡片直接指向各实验的 `offline.html` |
| **双击单个 `offline.html`** | 只发某一个实验 | 打开任意实验目录，双击 `offline.html` |
| **本地服务器** | 开发调试（改完源码立刻可见） | `cd zeeman-textbook && node serve.mjs 5219`，浏览器开 `http://127.0.0.1:5219` |
| **任意静态服务器** | 部署到自己的站点 | 整个目录上传，访问 `http://你的站点/zeeman-textbook/` |

> `index.html` 用原生 ES Module，**必须走 http(s)**；`file://` 会被 CORS 拦。
> 这就是每个目录都配一个 `offline.html` 的原因。

修改源码后重建单文件版：

```bash
cd lcd
node build-offline.mjs      # 生成 offline.html（内联全部 JS/CSS）
```

## 四、部署

仓库根目录就是一个实验索引页（`index.html`），29 个实验是它的子目录，
所以**把整个仓库传到服务器上任意子目录就能用** —— 本站就是这么部署的：

```
aphysics.cn/cpe/            仓库根目录，index.html 是实验索引
aphysics.cn/cpe/zeeman/     各实验（目录名即 URL）
```

- 路径全是相对的，换目录名、换域名都不用改代码；
- 每个实验也能单独拷走：`index.html` + `src/` + `vendor/` + `serve.mjs` 四个即可；
- 根目录那个空的 `.nojekyll` 只是让 GitHub Pages 跳过 Jekyll，对 Nginx / Apache 无影响。

每个实验的 `index.html` 都走原生 ES Module，**必须经 http(s) 访问**；`offline.html` 才支持双击。

## 五、仓库结构

```
cpe/
├── helmholtz/                    一个实验 = 一个自包含目录
│   ├── index.html                入口（ES Module + importmap）
│   ├── offline.html              单文件版（构建产物，已入库便于分发）
│   ├── src/
│   │   ├── core/*.js             物理引擎：纯函数、不碰 DOM，可 node 单测
│   │   ├── scene/bench.js        三维装置（three.js）
│   │   ├── ui/                   视场 / 图表 / 主题令牌 / 样式
│   │   └── main.js               状态机与界面绑定
│   ├── vendor/three/             three.js r16x + OrbitControls（含 LICENSE）
│   ├── serve.mjs                 零依赖静态服务器
│   ├── build-offline.mjs         生成 offline.html
│   └── README.md                 该实验的物理模型、参数、实现要点
├── lcd/  michelson/  ...         其余 27 个实验，结构相同
├── index.html                    在线版索引（链到各实验 index.html，走 http）
├── index-offline.html            离线版索引（链到各实验 offline.html，可 file:// 双击）
├── docs/                         仓库预览图
├── LICENSE                       MIT
└── README.md
```

## 六、实现约定（想改代码的话）

1. **物理与渲染分离**：`src/core/` 只做数学，输入纯参数、输出纯数据；
   3D 与 DOM 只负责"把数变成图和字"。
2. **单一数据源**：面板、图表、3D 上的同一个量必须由同一个常数算出来。
   凡是"手填的数字"最终都会和物理模型打架。
3. **教科书口径优先**：能按教材算的就按教材算，误差来源（分度值、回程差、瞄准容差）
   显式建模，而不是给一个"看起来差不多"的随机数。
4. **零依赖**：不给项目加运行时依赖；图表（`MiniChart`）、视场、仪器面板都是自己画的。
5. **主题两层**：DOM 走 CSS 变量（`[data-theme="light"]`），Canvas/3D 走 `theme.js` 的令牌，
   `applyTheme()` 就地改写；实物的颜色不跟主题，台面/地面/背景跟。

## 七、许可

- 本仓库代码：**MIT**，见 [LICENSE](LICENSE)。可自由使用、修改、商用，保留版权声明即可。
- [three.js](https://threejs.org)：MIT，各目录 `vendor/three/LICENSE` 已随附。
- 部分实验题名与实验步骤参考公开出版教材，
  **教材正文与图表不包含在本仓库内**。

欢迎提 issue 指正物理模型或数值；如果拿去上课，告诉我一声就好。

<h1 align="center">
  <img src="docs/images/git-city.svg" width="100%" alt="Git 城市 · Git City">
</h1>

<p align="center">
  把 Git 仓库变成一座可以漫游的三维城市。<br>
  拖动时间轴看街区生长，进楼读当时的源码。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/images/timeline.webp">10 秒演示</a> ·
  <a href="docs/guide.md">使用手册</a> ·
  <a href="README.en.md">English</a>
</p>

## 快速开始

需要 Node.js 22.18 或更高版本、npm、Git 和支持 WebGL 2 的浏览器。

```sh
git clone https://github.com/AhsokaTano26/git-city.git
cd git-city
npm ci
npm start
```

打开 [127.0.0.1:4178](http://127.0.0.1:4178/)。首次启动会自动构建并载入 Chart.js 离线示例。macOS 用户也可以在克隆后双击 `启动 Git 城市.command`。

**打开自己的仓库**　点左上角的仓库名，输入本地仓库的绝对路径，点「生成城市」。仓库较大时，可在「源码目录」填 `src` 或 `packages/core`，只看其中一部分。

Git 城市默认在本机读取已提交的历史。想看还没提交的代码，可以在时间轴上开启[工作区预览](docs/guide.md#工作区预览)。浏览和对比都不会修改仓库、运行目标项目或上传源码。

## 逛逛 Chart.js

[![Chart.js 4.4.0 的城市夜景，河道两岸是 core、helpers 和 types 等街区。点击播放十年变迁。](docs/images/city.webp)](docs/images/timeline.webp)

2013 年，[Chart.js 的第一次提交](https://github.com/chartjs/Chart.js/commit/a9dcf88378a1e626fc4cf58c8708053ffbe89cf7)只建了一栋楼。十年后，[4.4.0](https://github.com/chartjs/Chart.js/commit/7ccd4a2d1463b0c5082de2538857554d9428d8d3) 发布时，城里有 **10 个街区、89 栋楼、23,915 行代码**。

### 一次合并，六栋楼变成三十五栋

打开「建设史」，点 2016 年的「扩建 29 栋」。在提交 `4248247` 前后切换，能看到旧的六个文件消失，新的 35 栋楼分布在六个街区。点「v4.4.0」回到示例的默认版本。

切到「调用路线」，在「选择路线」中搜索 `getDatasetMeta`。点底栏的 A 和 B，就能对照 `plugin.colors.ts` 第 58 行的调用与 `core.controller.js` 第 852 行的定义。点「打开定义文件」进入整份源码。

<p>
  <a href="docs/images/story.webp"><img src="docs/images/story.webp" width="49%" alt="建设史停在第 184 次提交，可以切换提交前后"></a>
  <a href="docs/images/route.webp"><img src="docs/images/route.webp" width="49%" alt="从插件到控制器，街道随两个文件之间的函数调用亮起"></a>
</p>

### 二楼的第 94 行

在默认提交 `7ccd4a2` 的「地图」里点「漫游」。你会站在 `core.controller.js` 门前。想去别处，点小地图就能按文件名或地标导航。按 `E` 进楼，在「大纲」里点 `determineLastEvent`。[第 94 行](https://github.com/chartjs/Chart.js/blob/7ccd4a2d1463b0c5082de2538857554d9428d8d3/src/core/core.controller.js#L94)亮了，窗外是二楼的街口。滚到文件末尾，就到了 19 楼。

<p>
  <a href="docs/images/entrance.webp"><img src="docs/images/entrance.webp" width="49%" alt="街道视角，门牌是 core.controller.js，按 E 进入"></a>
  <a href="docs/images/reader.webp"><img src="docs/images/reader.webp" width="49%" alt="二楼的源码阅读器，函数 determineLastEvent 位于第 94 行"></a>
</p>

### 找回一栋拆掉的楼

按两次 `Esc` 回到地图。点时间轴上的提交短码，搜索并选中 `d6ac7d8`，再点「下一次提交」。到了 [`aa652df`](https://github.com/chartjs/Chart.js/commit/aa652df240a98a5283381591bed0bca555cc5b55)，建筑数从 53 降到 46。

点「对比」，七栋被拆掉的楼只剩红色轮廓。在变更清单里点 `Chart.Bar.js`，再点差异左侧的行号，就能回到拆除前，读完这个文件的 11 行代码。

<p>
  <a href="docs/images/compare.webp"><img src="docs/images/compare.webp" width="49%" alt="版本对比中，七栋被拆除的建筑以红色轮廓标出"></a>
  <a href="docs/images/diff.webp"><img src="docs/images/diff.webp" width="49%" alt="Chart.Bar.js 被删除的 11 行代码，点击左侧行号能读到旧版"></a>
</p>

### 改了一个函数，哪些楼会受影响？

在默认版本打开「分析 → 函数关系」，搜 `_drawfill`。左图里，三个调用者都在 `index.js`。点 `L63` 可以查看第一次调用，点函数名则沿着这条路继续走。

再从时间轴搜索 `185bb97`，打开「对比 → 影响」。这次只改了 `helpers.options.ts`，两层内却有七个上游文件。展开 `element.line.js`，可以沿四次调用回到 `createContext`。这些是静态分析找到的排查线索。

<p align="center">
  <a href="docs/images/functions.webp"><img src="docs/images/functions.webp" width="49%" alt="Chart.js 中 _drawfill 的三个调用者和四个调用目标"></a>
  <a href="docs/images/impact.webp"><img src="docs/images/impact.webp" width="49%" alt="从 element.line.js 经 helpers.segment.js 回溯到改动位置"></a>
</p>

## 读懂地图

目录是街区，源码文件是楼，行数决定楼高。跨文件调用沿道路连接，模块依赖走地下线路。同一仓库会话里，切换分支时相同路径的楼留在原址。

- [回放历史](docs/guide.md#地图和快捷键)　点「从头巡览」快速回放整个分支，按 `←` `→` 逐个查看提交。
- [定位文件](docs/guide.md#进楼读源码)　按 `⌘ K` 或 `Ctrl K`，按语言筛选，再搜文件名或路径。回车定位，点「进入建筑」。
- [找到主入口](docs/guide.md#市政厅与服务区)　金色的「市政厅」标记项目入口，例如 Go 服务的 `cmd/app/main.go`。
- [沿街追踪](docs/guide.md#建设史和调用路线)　点某栋楼的「调用道路」，选一条关系，对照调用处和定义处。
- [跨服务寻路](docs/guide.md#行政区与业务路线)　打开「分析 → 业务路线 → 两点寻路」，沿调用、RPC 和接口声明查找关联。
- [追踪函数](docs/guide.md#函数关系)　点函数名查看上下游，点行号进入调用处或定义处，同一文件里的辅助函数也能跟进。
- [查看热点](docs/guide.md#城市健康)　在「分析 → 城市健康」里看哪些文件改得最勤、谁改过、楼龄有多长。
- [比较分支](docs/guide.md#版本对比和合并历史)　点「对比」，给 A、B 各选一个分支和提交。本地仓库还可以展开合并历史。
- [检查本地改动](docs/guide.md#工作区预览)　在当前分支点「工作区」，对照 HEAD、暂存区和工作区。保存后地图自动更新。点「查看 HEAD 到工作区的影响」列出关联文件和测试。

## 语言支持

同一座城里可以有 Python 服务、Rust 工具和 TypeScript 前端。打开一栋楼，点「调用」跳到实现，再从被调用方回到原来的那一行。C 和 C++ 的依赖会指向头文件，找到唯一实现时，调用会直接指向函数体。

Git 城市能识别 **78 类语言和文件格式**。其中 44 类使用语法树，32 类按常见写法提取声明或引用。Jupyter Notebook 按内核语言解析代码单元，Ziggy 支持阅读和对比。生成代码默认隐藏。分析在本机完成，无需安装目标语言的编译器。

[各语言支持到哪一步](docs/guide.md#语言和调用关系) · [生成代码过滤](docs/guide.md#自动生成的文件) · [仓库大小限制](docs/guide.md#容量和渲染)

## 开发与许可

用 `npm run dev` 启动开发服务，用 `npm test` 运行测试。[构建和浏览器测试](docs/guide.md#开发和验证) · [CI](https://github.com/AhsokaTano26/git-city/actions/workflows/ci.yml)

[MIT](LICENSE) © Tano · 内置 [Chart.js](https://github.com/chartjs/Chart.js) 示例保留[原始许可和版权声明](demo/LICENSE-Chart.js.txt)。

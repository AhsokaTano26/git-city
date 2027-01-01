<h1 align="center">
  <img src="docs/images/git-city.svg" width="100%" alt="Git City">
</h1>

<p align="center">
  Explore Git history as a 3D city.<br>
  Step inside a building to read the code at any commit.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/images/timeline.webp">10s demo</a> ·
  <a href="docs/guide.md">Guide (中文)</a> ·
  <a href="README.md">中文</a>
</p>

## Quick start

You'll need Node.js 22.18 or later, npm, Git, and a browser with WebGL 2.

```sh
git clone https://github.com/AhsokaTano26/git-city.git
cd git-city
npm ci
npm start
```

Open [127.0.0.1:4178](http://127.0.0.1:4178/). The first run builds the app and loads an offline copy of Chart.js. On macOS, you can also double-click `启动 Git 城市.command` after cloning.

**To explore your own repository**, click the repository name at the top left, paste its absolute path, and select **生成城市**. For a large project, try entering `src` or `packages/core` in **源码目录** first.

Git City reads committed history by default. To include local edits, enable the workspace preview (**工作区**) on the timeline. Git City never checks out a branch, runs code from the target repository, or uploads your source.

## A walk through Chart.js

[![Chart.js 4.4.0 at dusk. Bridges link the core, helpers and types neighborhoods. Click to watch ten years of history.](docs/images/city.webp)](docs/images/timeline.webp)

[The first Chart.js commit](https://github.com/chartjs/Chart.js/commit/a9dcf88378a1e626fc4cf58c8708053ffbe89cf7) put one building on the map in 2013. Ten years later, [version 4.4.0](https://github.com/chartjs/Chart.js/commit/7ccd4a2d1463b0c5082de2538857554d9428d8d3) spans **10 neighborhoods, 89 buildings, and 23,915 lines of code**.

The interface is in Chinese. The labels below match the buttons in the app.

### A single merge changes the skyline

Open **建设史** (history) and select **扩建 29 栋** in 2016. Switch between **提交前** and **提交后** to see how commit `4248247` replaced six source files with 35 files in six neighborhoods. Choose **v4.4.0** to return to the default revision.

Open **调用路线** (call routes) and search for `getDatasetMeta` under **选择路线**. Select A or B to compare the call at line 58 of `plugin.colors.ts` with its definition at line 852 of `core.controller.js`. **打开定义文件** opens the full implementation at that line.

<p>
  <a href="docs/images/story.webp"><img src="docs/images/story.webp" width="49%" alt="A stop in the construction history, before and after commit 184"></a>
  <a href="docs/images/route.webp"><img src="docs/images/route.webp" width="49%" alt="A highlighted call from the plugin to the controller, with both source lines"></a>
</p>

### Line 94 is on the second floor

At the default commit, `7ccd4a2`, open **地图** (map) and click **漫游** to start outside `core.controller.js`. Click the street map to get walking directions to any file or landmark. Press `E` to enter, then select `determineLastEvent` in the outline (**大纲**). [Line 94](https://github.com/chartjs/Chart.js/blob/7ccd4a2d1463b0c5082de2538857554d9428d8d3/src/core/core.controller.js#L94) lights up, and the window looks out onto the street from the second floor. Scroll to the end of the file to reach floor 19.

<p>
  <a href="docs/images/entrance.webp"><img src="docs/images/entrance.webp" width="49%" alt="Street view of the entrance to core.controller.js, with a prompt to press E"></a>
  <a href="docs/images/reader.webp"><img src="docs/images/reader.webp" width="49%" alt="The reader on floor two with determineLastEvent highlighted on line 94"></a>
</p>

### Visit a demolished building

Press `Esc` twice to return to the map. Click the short commit hash on the timeline, search for `d6ac7d8`, select it, then click **下一次提交** to advance to [`aa652df`](https://github.com/chartjs/Chart.js/commit/aa652df240a98a5283381591bed0bca555cc5b55). The building count drops from 53 to 46.

Click **对比** to see the seven missing buildings outlined in red. Select `Chart.Bar.js` in the change list, then click a line number on the left of the diff to read all 11 lines before the file was deleted.

<p>
  <a href="docs/images/compare.webp"><img src="docs/images/compare.webp" width="49%" alt="The comparison view marks seven demolished buildings with red outlines"></a>
  <a href="docs/images/diff.webp"><img src="docs/images/diff.webp" width="49%" alt="All 11 removed lines of Chart.Bar.js with links to the previous revision"></a>
</p>

### Who calls the function I just changed?

At the default revision, open **分析 → 函数关系** and search for `_drawfill`. All three callers live in `index.js`. Click **L63** to read the first call or pick a function to keep exploring.

Now search the timeline for `185bb97`. Choose **对比 → 影响**. Only `helpers.options.ts` changed, yet seven files are upstream within two levels. Expand `element.line.js` to follow four calls back to `createContext`. These are leads from static analysis.

<p align="center">
  <a href="docs/images/functions.webp"><img src="docs/images/functions.webp" width="49%" alt="Three callers and four callees of _drawfill in Chart.js"></a>
  <a href="docs/images/impact.webp"><img src="docs/images/impact.webp" width="49%" alt="Tracing the impact of a change through helpers.segment.js to element.line.js"></a>
</p>

## Reading the map

Directories form neighborhoods. Each source file gets a building whose height reflects its line count. Roads trace calls between files, and subway lines trace module dependencies. Switch branches in the same session and each path keeps its address.

- **Replay history** with **从头巡览** or step through commits using `←` and `→`.
- **Find a file** with `⌘ K` or `Ctrl K`. Filter by language, then search by name or path. Press Enter to locate the building and click **进入建筑** to read the code.
- **Find the entry point** by looking for the gold City Hall (**市政厅**). In a Go project it might be `cmd/app/main.go`.
- **Trace a call** through **分析 → 业务路线 → 两点寻路**. Follow links between calls, RPCs, and interface declarations.
- **Find hotspots** under **分析 → 城市健康**. See which files changed most often, who changed them, and when they first appeared.
- **Compare branches** in **对比** by picking a branch and a commit for each side. In a local repository, you can also explore the commits brought in by a merge.
- **Preview local changes** on the checked-out branch. Open **工作区** and click **开启工作区预览** to compare HEAD, the staging area and the working tree. Save a file to update the map. Use **查看 HEAD 到工作区的影响** to see potential callers and related tests.

## Language support

A Python service, a Rust CLI, and a TypeScript frontend can share a city. Follow a call to its definition or jump back to the caller. For C and C++, subway lines lead to headers and roads lead to function bodies when there is a unique match.

Git City recognizes [78 languages and file formats](server/languages.ts). It uses syntax trees for 44 and language-specific rules for 32. Jupyter notebooks use the kernel language for code cells. Ziggy files support reading and comparison. Analysis runs locally without installing the target language's compiler. Generated files are hidden by default.

The reader shows how each file was analyzed. Dynamic dispatch, macros and runtime imports can leave gaps in the map. [Coverage and limits (中文)](docs/guide.md#语言和调用关系) · [Generated file filters](server/generated.ts)

## Development and license

Use `npm run dev` for local development, `npm test` for the test suite, and `npm run test:browser` for desktop and touch tests in Chrome. [Build and test guide (中文)](docs/guide.md#开发和验证) · [CI](https://github.com/AhsokaTano26/git-city/actions/workflows/ci.yml)

[MIT](LICENSE) © Tano · The bundled [Chart.js](https://github.com/chartjs/Chart.js) demo retains its [original license and copyright notice](demo/LICENSE-Chart.js.txt).

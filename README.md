# Rony の 时空渡桥 · Planar Bridge

基于 **Vite + React + TypeScript** 重构的个人网站索引站（`guide.yesord.top`）：

- **纯粹完整油画时空渡桥开场**：全屏无文字、无提示呈现完整万智牌《时空渡桥》油画原画（支持在右下角设置中切换 *Kaladesh Inventions · Raymond Swanland* 与 *Aether Revolt · Chase Stone* 两版原画，并预留 `CUSTOM_PORTAL_VIDEO_URL` 自定义视频槽），结合 WebGL 动态流体漩涡着色器与 3D 粒子电弧；点击画面或向下滚动直接触发穿门潜入动效。
- **3D 纵深延伸世界线空间**：穿越后进入 3D 透视世界线隧道，随滚动、方向键或点击远方坐标信标不断向前延伸发光世界线；**世界线抵达站点瞬间触发光环冲击并展开该站点内容**。
- **底部悬浮世界线变动率仪**：辉光管变动率仪常驻页面下方中央，仅在 3D 世界线延伸到达站点时实时滚动定格至该站点的世界线变动率，并提供精简节点进度轨快速直达任意位面。
- **右下角纯图标悬浮设置按钮**：常驻右下角的极简齿轮图标按钮，统一收纳油画版本切换、充能/静默动效、返回传送门/进入世界线、搜寻牌库（`Ctrl+K`）、`⑧, ↷` 随机跃迁、位面编年史与联络二维码。
- **完整保留原 `static/subsite/` 子站路径**：所有原静态子站位于 `public/static/subsite/`，打包后原路径输出至 `dist/static/subsite/`。

## 本地开发与构建

```bash
npm install
npm run dev      # 本地预览
npm run build    # TypeScript 检查 + 生产打包输出至 dist/
npm run preview  # 预览 dist 生产产物
```

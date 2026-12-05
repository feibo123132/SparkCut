# SparkCut 粒子剪辑台

在本机导入和剪辑实拍视频，叠加烟花或由图片、文字生成的粒子图案，再导出 MP4。

## 本机启动

需要 Node.js 22.18 或更新版本、pnpm 10.30.2，以及 PATH 中的 `ffmpeg` 和 `ffprobe`。

```powershell
pnpm install --frozen-lockfile
pnpm run dev
```

打开 [http://127.0.0.1:4173](http://127.0.0.1:4173/)。Windows 也可双击 `启动剪辑台.cmd`。

## 构建与运行

```powershell
pnpm test
pnpm build
pnpm start
```

推送到 `main` 会触发 GitHub Actions 安装依赖、运行测试并生成构建包。构建包也可通过 `pnpm install --frozen-lockfile` 和 `pnpm start` 在本机运行。项目、导入素材和导出视频保存在本机的 `.data` 目录。

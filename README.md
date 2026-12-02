# MeloX 酷狗概念版

目录试用版提供访客歌曲搜索，沿用 Android 宿主的概念版搜索协议。播放、歌词、登录、签到和个人歌单待迁移。真实设备及接口验收待完成。

运行 `npm run build` 生成 `dist/melox-kugou-lite-0.1.5.0.melox-plugin`，在 MeloX 的音乐源插件页导入。

源码使用 GPL-3.0-only。打包脚本许可见 `BUILD-SCRIPT-LICENSE`。

访客模式支持按 FileHash 查询并显示行同步歌词。

支持酷狗公开曲目的访客播放。返回实际音质并跳过明显偏短的音频。

逐字歌词解压使用 fflate 0.8.2，许可见 `vendor/fflate.LICENSE`。

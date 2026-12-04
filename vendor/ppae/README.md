# PPAE 运行包

- 上游 [Mairon31/ppae-engine](https://github.com/Mairon31/ppae-engine/tree/ed98da220d9ac30e35b23da555d60f5a0ec84a51)
- 版本 `0.2.0-alpha.1`，提交 `ed98da220d9ac30e35b23da555d60f5a0ec84a51`
- [Apache-2.0 许可证](https://github.com/Mairon31/ppae-engine/blob/ed98da220d9ac30e35b23da555d60f5a0ec84a51/LICENSE) 随包保留
- 压缩包 SHA-256 `8efb7dc95fb4b8bc1507494d803137b15e193971817fa1c9132ee38e4c34048e`

上游尚未发布 npm 包。本地依赖内含上游未修改的引擎入口编译产物、TypeScript 声明、README 和许可证。安装使用仓库中的包及 Bun 锁文件。

用以下命令从固定提交重新构建。命令在 PPAE 源码根目录运行，Bun 使用 1.4.5，TypeScript 使用 6.0.3。

```sh
tsc --ignoreConfig --declaration --emitDeclarationOnly --strict --skipLibCheck --moduleResolution bundler --module esnext --target ES2022 --rootDir src --outDir dist src/index.ts
bun build src/index.ts --target=node --minify --outfile dist/library/index.js
npm pack --ignore-scripts
```

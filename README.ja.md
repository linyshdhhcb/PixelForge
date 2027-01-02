<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[ドキュメント](docs/README.md) · [動作確認の範囲](docs/architecture/capabilities.md) · [変更履歴](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

**PixelForge** は **ACP** を通じて、PC 上の **Codex、Claude Code、OpenCode** にゲーム素材の制作を依頼できます。2D スプライト、キャラクターアニメ、スキルのエフェクト、3D ボクセルモデルなど、作りたいものを言葉で伝えてください。自分の LLM API を接続したり、オープンソースのピクセルエディターで手描きしたりすることもできます。

![農場、メカ、ダンジョンの騎士をあしらった PixelForge のドット絵工房](docs/media/banner.png)

<p align="center">
  <a href="#acp-でローカルエージェントを接続する">ACP で接続</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">PixelForge をオンラインで試す</a> · <a href="https://linyshdhhcb.github.io/PixelForge/en/guide/">ドット絵入門</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">Windows x64 版をダウンロード</a> · <a href="#クイックスタート">ソースから起動</a> · <a href="#機能一覧">ブラウザ版とローカル版を比較</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## ACP でローカルエージェントを接続する

**Windows 版**または[ソースから起動した環境](#クイックスタート)を使います。オンラインデモから PC 上のプログラムは起動できません。PixelForge は [ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction) で依頼を送り、エージェントの描画指示をゲーム素材に変えます。

使いたいエージェントにログインし、単独で質問に答えられることを確認します。下から **1 つ**選んでください。

| Agent | 必要なもの | 実行ファイル | 引数 |
| --- | --- | --- | --- |
| Codex | [Codex 用 ACP アダプター](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | 空欄 |
| Claude Code | [Claude 用 ACP アダプター](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | 空欄 |
| OpenCode | [OpenCode CLI は ACP 内蔵](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. **モデルとエージェント** → **ローカルエージェント** → **インストール済みのエージェントを検索** を開き、使うエージェントの横の **使用** をクリックします。
2. **見つからない場合**は **ACP Registry を開く** でアダプターを検索し、利用可能なら **インストール** を押します。自分の権限で動くため、信頼できるソフトだけを選んでください。
3. **ACP 接続をテスト** を押し、成功したら **エージェントを保存** を押します。エージェントのアカウントを使うので Chat API キーの入力は不要です。テストや生成で利用枠を消費したり料金が発生したりする場合があります。
4. ホームで「透明背景に金の錠前が付いた 32×32 の宝箱を描いて」と入力し、**プロジェクトを作成** を押します。ワークベンチで「錠前は金色のまま、ふたを開けて」と頼み、変更前後を比較してから採用します。

**ACP と MCP の違い**　PixelForge からエージェントに依頼するなら ACP、エージェントから PixelForge のツールを呼び出すなら MCP を使います。

**手動設定。** **カスタムコマンドを入力** で名前を付け、上の表に従います。OpenCode はコマンドに `opencode`、引数に `acp` を単独の行で入力します。Windows では `.exe` のフルパスを使います。JS ならコマンドは `node`、最初の引数はスクリプトのパスです。失敗したらログイン状態と ACP v1・ツール呼び出しの対応を確認してください。

**自分の API を使う場合**は **内蔵エージェント** を選んで **エージェントを保存** を押します。**Chat / Coding モデル** でプロバイダー、Base URL、Model ID、API キーを入力し、**接続テスト** の後に **モデルを保存** を押します。手描きならホームの **自由制作** を選びます。

## サンプルと言語

**サンプルプロジェクトは 8 件、ダウンロードできる素材は 979 点です。内訳はアニメーション 510 点、静止画 469 点です。** ライブラリでは、同じスキルの各段階を 1 枚のカードにまとめ、全 911 枚を表示します。[スターターパッケージのマニフェスト](starter/manifest.json)の素材総数には、スキルの各段階に使う素材 68 点が含まれます。メディアファイルは重複を除いて 1969 件です。

**表示言語** · オンライン版、Windows デスクトップ版（v0.3.6）、ソースから起動したローカル版では、ツールバーから簡体字中国語、英語、日本語、韓国語、スペイン語、ポルトガル語（ブラジル）、ロシア語を選べます。初回はブラウザーの言語に合わせます。ブラウザーはサイトごとに選択した言語を記憶します。Windows 版を再起動すると、言語を選び直す必要がある場合があります。入力内容はそのまま送信され、追加の 5 言語では英語の計画設定が使われます。

## API キーなしで描いて動かす

ホームで**自由制作**を選ぶと、32 × 32 の透明なキャンバスが開きます。16、64、128 px の正方形にも切り替えられます。サイズごとに下書きがブラウザーに保存され、サイトデータを消去すると削除されます。

レイヤーを分けて描き、フレームを複製します。オニオンスキンで前のコマを見ながら次のポーズを調整し、表示時間を設定して PNG、アニメーション PNG（APNG）、スプライトシートに書き出せます。

**Windows 版とソース版のプロジェクト編集。** 素材のレタッチ画面でプロジェクトを保存すると、レイヤーとフレームがローカルサーバーに残ります。エフェクトの段階名や順番を変え、段階間でコマを移動し、イベントの発火フレームを設定できます。候補を保存して採用すると、ライブラリで全体と各段階を再生し、編集を再開できます。

## API キーは必要ですか？

API キーがなくても、[サンプル素材の閲覧とダウンロード](https://linyshdhhcb.github.io/PixelForge/library/)、[ゲーム 3 作品の試遊](#ゲームをプレイ)、[Godot 4.3 デモのダウンロード](https://linyshdhhcb.github.io/PixelForge/starter/)ができます。

- **ブラウザで生成** · OpenAI 互換の Chat サービスの API キーをご用意ください。モデルが描画コマンドを作成し、ブラウザ上の PixelBolt が 1 バッチあたり 1–4 枚の静止画を PNG 形式で描画します。[ブラウザ版の設定とデプロイ](docs/pages.md)
- **ローカルで生成** · [Windows アプリ](desktop/README.md)をインストールするか、[PixelForge をセルフホスト](#クイックスタート)します。Chat または Coding モデルを設定するか、ローカルでサインイン済みの ACP エージェントを使います。画像生成モデルの利用は任意です。

## 制作指示の入力から修正版の比較まで

- **生成前** · ローカルワークスペースで、素材の種類、見積もり費用、3D の利用可否を確認してから実行します。
- **処理が中断したとき** · ローカルで接続が切れたら、同じタブを再読み込みし、既存のタスクを確認してから再試行してください。オンライン版ではタブを開いたまま再読み込みせず、生成済みの画像をダウンロードし、一覧の失敗分だけを再試行できます。
- **書き出し前** · ライブラリで 2 つのリビジョンを比較し、変化したピクセルを強調表示したり、気になる箇所を等倍で確認したりできます。3D 素材の VOX ファイルと GLB ファイルを入手するには、モデルのパッケージをダウンロードします。

## 3D ボクセル作品集

[ボクセルモデルのダウンロードと、2D・3D ゲーム向けのファイルの選び方](https://linyshdhhcb.github.io/PixelForge/en/voxel/)

新しいローカルワークスペースで **Library → 3D 体素 · 造物工坊** を開きます。モデルを選ぶと、回転させたり、断面を確認したり、GLB、VOX、全 8 方向の画像を含む ZIP をダウンロードしたりできます。動画はブラウザでの操作を OBS で録画したものです。音声はなく、待ち時間を短縮しています。

| 赤いスポーツカー | 双発戦闘機 | 青緑の屋根のコテージ |
| :---: | :---: | :---: |
| ![赤いスポーツカー · 360°](docs/media/voxel/roadster.gif) | ![双発戦闘機 · 360°](docs/media/voxel/fighter.gif) | ![青緑の屋根のコテージ · 360°](docs/media/voxel/cottage.gif) |
| [生成の様子を見る](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [ZIP をダウンロード](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [生成の様子を見る](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [ZIP をダウンロード](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [生成の様子を見る](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [ZIP をダウンロード](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>8 方向のスプライトシート</summary>

**赤いスポーツカー**

![赤いスポーツカー](docs/media/voxel/roadster.png)

**双発戦闘機**

![双発戦闘機](docs/media/voxel/fighter.png)

**青緑の屋根のコテージ**

![青緑の屋根のコテージ](docs/media/voxel/cottage.png)

</details>

## ゲームをプレイ

このページで各作品の 1 分間の動画を視聴するか、キーボードとマウスで実際にプレイできます。動画には、スクリプトによる自動操作とあらかじめ選んだ戦闘シーンを使っています。録画には OBS を使い、音声は収録していません。

### Yimu Xiantian

畑を耕し、仙丹を練り、仙人を目指して修行しよう · [**プレイする**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [元の動画（MP4）](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![Yimu Xiantian のスプライト、作物、農具](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### Steel Embers

砲塔を建て、押し寄せる虫の大群を撃退しよう · [**プレイする**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [元の動画（MP4）](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![Steel Embers のメカ、敵、武器](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### Abyss Blade

全 10 階層のダンジョンを戦い抜こう · [**プレイする**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [元の動画（MP4）](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![Abyss Blade の主人公、守護者、装備](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## PixelForge のワークスペース

| ホーム | モデルの設定（入力例） |
|:---:|:---:|
| [![制作指示やテンプレートからプロジェクトを作成](docs/media/home.png)](docs/media/home.png) | [![モデルの設定（入力例）](docs/media/models.png)](docs/media/models.png) |

| プロジェクトの概要 | エージェントの作業画面 |
|:---:|:---:|
| [![プロジェクトの概要](docs/media/workbench.png)](docs/media/workbench.png) | [![エージェントの作業画面](docs/media/agent.png)](docs/media/agent.png) |

| 素材ライブラリ | 素材の詳細とアニメーションのフレーム |
|:---:|:---:|
| [![素材ライブラリ](docs/media/library.png)](docs/media/library.png) | [![素材の詳細とアニメーションのフレーム](docs/media/detail.png)](docs/media/detail.png) |

## 機能一覧

| 機能 | ブラウザ版 | ローカルワークスペース |
| --- | --- | --- |
| 自由制作 | レイヤー、コマ撮りアニメ、PNG、APNG、スプライトシート | レイヤー、コマ撮りアニメ、PNG、APNG、スプライトシート |
| ゲーム | API キーなしで全 3 作品のデモをプレイ | 同じ 3 作品をローカルファイルから起動 |
| サンプルを試す | ローカル版のみ | モデルの提供元を設定せずにスプライトの編集、アニメーションの再生、ボクセルモデルの回転が可能 |
| 素材ライブラリ | サンプルの検索、アニメーションのプレビュー、素材のダウンロード | 生成した素材の管理やリビジョンの確認も可能 |
| モデル | 自分の OpenAI 互換 Chat API キーを使用 | Chat、Coding、Image（任意）の各モデルとローカルの ACP エージェント |
| PixelBolt による生成 | 16 × 16 から 64 × 64 までの静止画を 1 バッチあたり 1–4 枚の PNG として生成 | スプライト、アニメーションの各フレーム、オートタイル |
| 3D ボクセル（試験機能） | ローカルワークスペースで利用可能 | ドット絵のスライスを重ねて立体化し、回転表示や GLB・VOX・PNG への書き出しが可能 |
| プロジェクト管理 | プロジェクトの作成、素材の追加、バッチ単位での削除 | バッチ処理の計画、品質チェック、タスクの再実行、リビジョンの比較 |
| エージェントの作業画面 | ローカル版のみ | キャンバス上でスプライト、アニメーション、ボクセル素材を作成できます。「Workflow tools」からプロジェクトの 6 つの画面に移動し、「Agent workbench」で作業画面に戻れます。ボクセルの編集結果は、検証を通過したものを承認してからダウンロードします。 |
| キャンバスとレタッチ | ローカルワークスペース | キャンバスに素材を配置し、レタッチでレイヤー、フレーム、エフェクトの段階とイベントを編集。プロジェクトを保存するか候補を提出できます。 |
| 高度な制作ツール | 既存のアニメーションとエフェクトのプレビュー | Aseprite のレイヤー、スケルタルアニメーション、エフェクト、タイルマップ |
| 書き出しと再利用 | 生成した PNG の保存、サンプルレシピと Godot デモのダウンロード | レシピの読み込み、承認済みリビジョンのパッケージ化、対応シーンの Godot への書き出し |
| 保存先 | 使用中のブラウザの IndexedDB | ローカルの SQLite データベースと素材ファイル |
| 開発者向けツール | ローカルサービスが必要 | MCP、CLI、SDK |

**オンラインで生成** · [Chat を設定](https://linyshdhhcb.github.io/PixelForge/settings/)して保存し、同じタブで **Open projects** を選びます。プロジェクト名と作りたいスプライトの説明を入力して生成します。プレビューをクリックすると PNG をダウンロードできます。

ブラウザは、選択したサービスに API キーとプロンプトを直接送信します。権限を制限したキーと、CORS に対応した信頼できる HTTPS エンドポイントを使用してください。テストや生成には料金がかかる場合があります。ページを再読み込みするとキーは消去されます。サイトデータを消去すると[ブラウザ内のプロジェクト](https://linyshdhhcb.github.io/PixelForge/studio/)も削除されるため、先に素材をダウンロードしてください。

## クイックスタート

Git、Node.js 20.9 以上、Bun 1.4.5 以上をインストールし、新しいターミナルを開きます。

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[ホーム](http://127.0.0.1:3001/) · [ライブラリ](http://127.0.0.1:3001/library) · [デモをプレイ](http://127.0.0.1:3001/starter)

ローカルワークスペースの「Home」または空の「Agent workbench」で **Try a sample** を選びます。モデルを使わずに、*Yimu Xiantian* に登場する 32 × 32 のじょうろを編集できます。ワンクリックで温かみのあるオレンジやアイスブルーに色を変えたり、1 ピクセルずつ描いたりできます。操作の取り消しややり直し、元の画像への復元も可能です。

- **Animation** では、4 フレームの待機アニメーションをループ再生します。コマ送りで確認したり、全フレームを一列に並べた画像（ストリップ）をダウンロードしたり、1 フレームだけ複製して編集したりできます。元のストリップは変更されません。
- **3D voxel** では、コテージを 8 方向から見た画像が開きます。**3D model** を選ぶと、WebGL 2 を使って回転や拡大・縮小ができます。WebGL 2 に対応していない環境でも、8 方向の画像を確認したり、VOX と GLB を含む元の ZIP をダウンロードしたりできます。

サンプルを切り替えたりウィンドウを閉じたりする前に、編集した PNG をダウンロードしてください。サンプルの編集内容はプロジェクトに保存されません。

サンプルの閲覧、試遊、ダウンロードに API キーは不要です。セットアップ時にサンプルが追加されるのは新規ワークスペースだけです。空の状態で始めるには、初回起動前に `PIXELFORGE_STARTER_DATA=0` を設定してください。

ヘッダーで言語を切り替えられます。門の前まで歩くとポータルが起動し、スペースキーを押すと魔法を使えます。モバイルでは画面上のボタンで操作します。Godot 4.3 で実行するには、サンプルを展開して `project.godot` を開き、F5 キーを押します。

![ダンジョンのポータル（等速再生）](docs/media/desktop-chime.gif) **64 × 64 · 6 フレーム · 0.6 s**

[モバイル表示](docs/media/mobile-scene.png) · [Godot プロジェクト](starter/godot.zip) · [オフラインギャラリー（ローカルで開く）](docs/media/index.html)

## 初めての素材を作る

1. 「Models & Agents」で OpenAI 互換の Chat または Coding モデルを設定するか、ローカルでサインイン済みの ACP エージェントを選びます。Image プロバイダーの設定は任意です。
2. 「Home」で **Start with a template** を選ぶか、以下の制作指示を入力します。テンプレートを選ぶと、エディターに内容が入力されるだけで、まだ生成は始まりません。利用量に関する注意書きを確認し、**Create project** をクリックします。描画前にバリエーションを確認するには、**Options** で **Review plan first** にチェックを入れます。計画の作成にも料金がかかる場合があります。

   > 見下ろし型のファンタジーゲーム用に、32×32 の真鍮製ランタンを描いてください。背景は透明にし、左上から光を当ててください。持ち手の輪郭はくっきりと、中心の灯りは温かみのある琥珀色にしてください。

3. 作業画面で、エージェントが計画を立て、描画し、結果を確認する様子を見てみましょう。「持ち手はそのままで、台座に緑青を加えてください」と追加で指示してみてください。候補を採用する前に、修正前後のリビジョンを比較します。
4. 「Review」で結果を確認し、「Delivery」から採用したリビジョンを単一ファイルまたはパッケージとしてダウンロードします。Godot に書き出せるシーンは、書き出し前に配置を確認してください。

ローカル版の「Delivery」ページでは、ポータブル ZIP のプレビューでファイルサイズ、実行時の依存関係、ファイルの不足を確認できます。キャラクターのベース、アニメーションクリップ、アイテムには **Godot characters and items** を、承認済みのシーンには **Playable Godot project** を選びます。Windows では、パスの短い場所に展開してからプロジェクトを開いてください。VOX と GLB が必要な場合は、ボクセル素材ごとの ZIP を使用してください。ポータブル ZIP に含まれるのはボクセル素材のカバー画像だけです。

2D 選択中にボクセルモデルを指定したら、**Switch to 3D** を押します。入力した文章は残り、まだ生成は始まりません。**Options** でグリッドとフレームサイズを調整するか、初期値のまま **Create project** を押します。ワークベンチの **Export** では、すべてのファイルを含むボクセル ZIP が最初に選択されます。平面の絵が欲しい場合は「ボクセル風の 2D スプライト」と指定してください。

送信前に、プロンプトの横に表示される出力内容とモデルの使用量を確認します。「Quick edits」を使うと下書きが入力されます。対象のリビジョンを確認して「Edit」を選ぶと、指示が送信されます。「Details」では、承認済みのリビジョンを切り替えて、特定のファイルをプレビューしたりダウンロードしたりできます。候補を書き出すには、先に承認してください。

ローカルのワークスペースで承認済みの 64 × 64 の立ち絵を開き、**Make idle animation** を選びます。スマートフォンでは先に **Details** を開きます。あごかヘルメットの下端をクリックしてガイドを合わせ、向き、利き手、目印を確認してデザインを承認します。もう一度確認すると、呼吸を繰り返す 4 フレームのアニメーションができます。承認後に GIF または PNG シートをその場でダウンロードできます。処理は端末内で完結し、モデルは呼び出しません。背景は透明にし、頭の上に少なくとも 1 行の余白を残してください。

ローカルの「Agent」モードで `PIXELFORGE_VOXEL=1` を設定し、承認済みの PNG を 1 枚選んで **Make a static voxel model** をクリックします。背景が透明で、形がひとつながりになっており、2 色以上を使ったスプライトが必要です。厚み、輪郭、背面の配色を調整します。このツールは、画像をモデルに送信せず、正面のシルエットから見えない面を端末上で推定します。8 方向の画像を確認し、候補を回転させてから承認すると、スライスの編集やボクセル ZIP のダウンロードができます。完成するのはリグやアニメーションを含まない静的なオブジェクトです。

アニメーションやボクセルをキャンバスに追加する前に、使うフレームや角度を選びます。「Retouch」を閉じると、選択中のレイヤー、表示倍率、操作の取り消し履歴が復元されます。編集結果を承認しても、既存のレイヤーは元のリビジョンを参照し続けます。書き出した透過 PNG に参照用の背景は含まれません。

作業画面で送信の成否を確認できない場合は、再送する前にジョブ履歴を確認してください。セッションストレージが使える環境では、同じタブを再読み込みすると、そのプロジェクトで送信を確認できなかった制作指示が復元されます。自動で再送されることはありません。

## 3D ボクセルの使い方（試験機能）

小物、武器、植物、建物、キャラクターなどの静的なモデルを 1 点ずつ生成できます。Windows デスクトップ版には Python が同梱され、既定で 3D が有効です。ソースから実行する場合は、Python 3.10 以上に PATH を通してください。Chat または Coding モデルか、ローカルの ACP エージェントを設定します。Image モデルや GPU での推論は不要です。モデルの呼び出しや再試行には料金がかかる場合があります。

ソースからインストールした場合のみ、次のコマンドを同じ PowerShell ウィンドウで実行します。

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

「Home」または作業画面で「3D voxel」を選び、作りたいものを 1 つだけ説明します。ライブラリでは 8 方向から確認でき、「Explore slices」を展開すると、モデルを回転させたりスライスの間隔を変えたりできます。素材ごとのボクセル ZIP には、VOX、GLB、下の層から順に並べた PNG ストリップ、アトラス、カバー画像、レシピ、メタデータが含まれます。プロジェクトの ZIP に入るのはカバー画像だけです。「Agent」で編集可能な承認済みモデルの「Slices」を開き、1 層ずつ描画や消去を行います。全 8 方向のプレビューを確認して、新しいリビジョンを承認します。以前のリビジョンには元のファイルが残ります。

リリース前に、全体のバランスや細部を確認してください。自動チェックでは、ファイルの整合性とボクセル同士のつながりを検証します。アニメーション、一括生成、シーンの書き出しにはまだ対応していません。[制作手順とテスト記録](docs/development/voxel/README.md)

## 技術的な特徴

- **生成計画** · バリエーションコンパイラが向き、動作、各段階、依存関係を確認します。項目が多い場合は、自動的に複数のバッチに分割します。独立したジョブは並列で実行し、依存関係があるジョブは先行ジョブが検証に合格するまで待機します。
- **障害からの復旧** · ワーカーはリースとチェックポイントを使います。再試行時にも同じエンジンを使えるよう、生成計画ごとにバージョンを固定します。影響のあった部分だけを再実行し、トレース ID で API とワーカーのログを追跡できます。
- **リビジョン管理** · 過去の結果を残して候補を比較し、承認済みのリビジョンを整合性の取れたセットとして納品できます。ライブラリではスキルのアニメーション全体を再生でき、詳細画面では各段階を個別に確認できます。
- **レシピの再利用** · 素材のレシピを確認し、「Home」から ZIP を別のプロジェクトに読み込めます。パッケージには、インデックスカラーのピクセルデータ、パレット、各フレームの矩形領域、表示タイミング、依存関係、PNG プレビューが含まれます。エンジン内部の非公開コマンドは含まれません。再度読み込むと、既存のコピーが再利用されます。

[ポータルのレシピをダウンロード](docs/media/desktop-recipe.zip)

![レシピの詳細](docs/media/desktop-recipe.png)

## 生成エンジン

| エンジン | 役割 |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | エージェントが作成した図形とキーフレームをラスタライズし、スプライト、アニメーション、オートタイルを生成します。 |
| Aseprite | オプションで Aseprite ネイティブのレイヤーと編集可能なソースファイルを生成します。 |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | リグ、レイヤー、タイムラインを検証し、プレビュー用のフレームを抽出します。 |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | Pixelbolt が描画した各段階を組み合わせ、1 つのエフェクトに仕上げます。 |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | グリッド、道、タイル、配置済みのオブジェクトからマップを構成します。 |
| [Image Provider](src/server/generation/engines/image-engine.ts) | 独立した画像生成モデルが出力した静止画を正規化します。 |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | アニメーションの各フレームをシートにまとめます。旧版の PPAE キャラクターと WFC レイアウトは、従来のテスト用データとして残しています。 |

### Aseprite

ワーカーを実行するマシンに Aseprite をインストールし、PATH を通すか `PIXELFORGE_ASEPRITE_PATH` を設定して再起動します。「Home」で Aseprite を選ぶか、「Scope」で次の生成計画に使う優先エンジンを設定します。ヘッドレスモードでの保存テストに成功すると、32×32 と 64×64 で、小物の静止画やアイコン、通常の小物アニメーションを作成できます。「Library」または「Delivery」から、該当するリビジョンの `.aseprite` ファイルをダウンロードできます。

オプションの画像レビューには、PATH または `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH` で指定したサインイン済みの Codex を使います。生成計画では、素材ごとに作成 1 回とレビュー 1 回の費用を見込みます。ワーカーはキーフレームのレビュー前に、検証済みの下書きを保存します。部分的な修正も Aseprite のネイティブチェックを通過する必要があります。レビューが中断した場合は、下書きに戻せます。

### DeepSeek + Pixelbolt

DeepSeek が描画コマンドを作成します。`PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` を `.env` に設定して再起動すると、ローカルのレシピを検索し、対象のキャンバスに小物のサンプルを試し描きしたり、キャラクターの動作ごとに動く部位を確認したりできます。設定例ではこの機能が有効です。変数を省略すると無効になります。

[参考資料](resources/pixelbolt-art/README.md) · [ライブラリ](resources/pixelbolt-art/library/README.md)

## 技術スタック

| レイヤー | 構成要素 |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| ストレージとジョブ | SQLite, SHA-256 CAS, Worker |
| メディア | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| テスト | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

「MCP」ページから Codex または Claude Code 用のローカル stdio 設定をコピーします。CLI と SDK は Web 版と同じ本番 API を使います。`prj_PROJECT` を自分のプロジェクト ID に置き換えてください。 [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## リポジトリの構成

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    生成計画とセッション
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   バリエーションコンパイラ
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     初期データ用 SQL、メディア、サンプルシーン
├─ resources/   描画用の参考資料
├─ vendor/      サードパーティ製コンポーネント
├─ scripts/     サービスとマイグレーション
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## 運用とトラブルシューティング

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- `PIXELFORGE_API_ORIGIN` のポート番号を `PORT` に合わせます（API の既定値は 3000）。Web 版は `PIXELFORGE_WEB_PORT`（既定値は 3001）を使います。 [ヘルスチェック](http://127.0.0.1:3000/api/v1/health)
- API とワーカーは `PIXELFORGE_DATA_DIR`（既定値は `data/`）を共有します。並列実行数は `PIXELFORGE_GENERATION_CONCURRENCY`、Bun のパスは `PIXELFORGE_BUN` で設定します。
- `.pixelforge/launcher.log` と `logs/yyyy-mm-dd/local-*.log` を確認してください。ログの保存先は `PIXELFORGE_LOG_DIR` で変更できます。

[環境変数](.env.example) · [アップグレードとロールバック](docs/guides/operations.md)

## 開発への参加

不具合を報告する際は、再現に使えるプロンプト、ジョブの状態、機密情報を伏せたエラー内容を添えてください。README を変更するには、共通テンプレートを編集し、すべての言語版を再生成します。スターターパッケージを差し替える場合は、固定しているダイジェスト値を更新し、空のデータベースから初回起動と再起動を確認してください。

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [コントリビューションガイド](CONTRIBUTING.md) · [テスト](docs/development/testing.md) · [スターターパッケージのマニフェスト](starter/manifest.json) · [セキュリティ](SECURITY.md)

## ライセンス

[MIT](LICENSE) · [サードパーティ製コンポーネントとサンプルの利用条件](THIRD_PARTY_NOTICES.md)

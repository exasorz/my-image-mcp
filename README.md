# image-mcp

画像の生成、AI による編集、sharp による加工を行う stdio MCP サーバーです。生成・編集・加工の結果を画像アップローダーに保存し、その参照 URL を返します。

## セットアップ

Node.js 22.18 以上が必要です。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd test
```

MCP サーバーへの登録方法は次の2通りです。

### 方法1: 資産一式をチェックアウトして `.env` を使う

リポジトリをチェックアウトし、依存関係をインストールした後 `.env.example` を `.env` にコピーして設定します。`.env` は MCP プロセスの作業ディレクトリに置きます。ローカル開発向けです。

```powershell
Copy-Item .env.example .env
# .env に各環境の API URL・モデル名・キーを設定
npm.cmd ci
npm.cmd run build
```

MCP 定義例:

```json
{
  "mcpServers": {
    "image-mcp": {
      "command": "node",
      "args": ["C:/path/to/my-image-mcp/dist/index.js"],
      "cwd": "C:/path/to/my-image-mcp"
    }
  }
}
```

### 方法2: GitHub から取得し、MCP 定義の `env` で設定

GitHub から取得するパッケージにはビルド済みの JavaScript が必要です。このリポジトリでは `dist` の実行用ファイルをコミットし、CLI のエントリポイントとします。変更を GitHub に反映した後、`npx -y github:exasorz/my-image-mcp` で起動します。実行時の機密値は `.env` に置かず、MCP 定義の `env` から環境変数として注入します。本番向けです。

```json
{
  "mcpServers": {
    "image-mcp": {
      "command": "npx",
      "args": ["-y", "github:exasorz/my-image-mcp"],
      "env": {
        "IMAGE_API_BASE_URL": "https://api.example.com/v1",
        "IMAGE_API_KEY": "<secret-from-secret-store>",
        "IMAGE_MODEL": "<model-name>",
        "UPLOAD_BASE_URL": "<private-uploader-base-url>",
        "UPLOAD_API_KEY": "<secret-from-secret-store>"
      }
    }
  }
}
```

実際の API キーは JSON 設定ファイルに直接書かず、MCP クライアントのシークレット管理・環境変数参照機能を使ってください。プロセス環境に設定済みの値は `.env` の値より優先されます。`.env` を使用しない場合はファイルを配置せず、必須環境変数をすべて `env` で渡します。ソースの取得方法が異なる場合は、`command`、`args`、作業ディレクトリの指定を環境に合わせてください。

ソースを変更した場合は `npm run build` を実行し、更新された `dist` 内の実行用 JavaScript もコミットしてください。Node.js は 22.18 以上が必要です。

`.env` はサーバープロセスのカレントディレクトリから読み込みます。`IMAGE_MCP_ENV_FILE` で別の env ファイルのパスを指定することもできます。すでに設定された環境変数が優先されます。キーは Git に登録しないでください。

| 環境変数 | 説明 |
| --- | --- |
| `IMAGE_API_BASE_URL` | OpenAI 互換 API のベース URL（例: `https://api.openai.com/v1`） |
| `IMAGE_API_KEY` | 画像 API のキー |
| `IMAGE_MODEL` | 使用するモデル |
| `UPLOADER_TYPE` | アップローダー種別。`proprietary`（既定・独自アップローダー）または `immich` |
| `UPLOAD_BASE_URL` | `proprietary` 利用時の非公開アップローダーのベース URL |
| `UPLOAD_API_KEY` | `proprietary` 利用時のアップローダーの Bearer キー |
| `UPLOAD_PATH` / `SHOW_PATH` | `proprietary` 利用時のアップロード・参照パス。既定は `/upload` / `/show` |
| `IMMICH_URL` | `immich` 利用時の Immich サーバー URL（例: `https://immich.example.com`） |
| `IMMICH_API_KEY` | `immich` 利用時の Immich API キー（`x-api-key`） |
| `IMMICH_ALBUM_ID` | `immich` 利用時の自動追加先アルバム UUID（任意。省略時はライブラリ全体のみに保存） |
| `IMAGE_API_TIMEOUT_MS` / `UPLOAD_TIMEOUT_MS` | タイムアウト。既定は 180000 / 60000 ミリ秒 |
| `MAX_DOWNLOAD_BYTES` | 画像サイズ上限。既定 26214400 バイト |
| `IMAGE_API_RESPONSE_FORMAT` | 必要な互換 API にのみ指定する `response_format`。既定では送信しません |
| `IMAGE_MCP_ENV_FILE` | 読み込む env ファイルのパス。既定はカレントディレクトリの `.env` |

画像 API は `/images/generations`、`/images/edits` と `data[].b64_json` をサポートしている必要があります。URL のみを返す API は未対応です。モデルやプロバイダーによって利用可能なパラメーターは異なります。

### Immich をアップローダーとして利用する場合

`UPLOADER_TYPE=immich` を指定すると、生成・編集・加工した画像を Immich にアップロードし、`{IMMICH_URL}/photos/{assetId}` の URL を返します。

- **アップロード先**: `POST /api/assets` により、API キー所有者の **ライブラリ全体（タイムライン）** に保存されます。`IMMICH_ALBUM_ID` にアルバムの UUID を指定した場合は、ライブラリへの保存後に該当アルバムへも自動追加されます（`PUT /api/albums/{albumId}/assets`）。
- **Immich API キーに必要な権限（Permissions）**:
  - `asset.upload`: 画像のアップロードに必須
  - `asset.download`: `edit_image` / `transform_image` / `get_image_info` でアップロード済み画像を取得するために必須
  - `albumAsset.create`: `IMMICH_ALBUM_ID` を指定してアルバムへ自動追加する場合に必須

## VS Code から利用

ビルド後、MCP の設定に以下を追加します。プロジェクトの絶対パスを実際のパスに置き換えてください。`cwd` で指定したディレクトリの `.env` を使います。`.env` を使わない場合は、上の本番向けの例と同じく `env` で必須変数を渡してください。

```json
{
  "servers": {
    "image-mcp": {
      "type": "stdio",
      "command": "node",
      "args": ["C:\\Develop\\my-image-mcp\\dist\\index.js"],
      "cwd": "C:\\Develop\\my-image-mcp"
    }
  }
}
```

実際の画像 API とアップローダーへの疎通は、有効な `.env` を設定した上で MCP クライアントから `generate_image` を呼び出し、返された URL をブラウザーで開いて確認してください。自動テストはローカルの模擬 API を使います。

## MCP ツール

- `guide_image_prompt`: あいまいな画像作成指示を詳細化するためのプロンプト作成ガイドです。主題・行動/状態・背景/場所・画風/スタイル・構図/アングル・照明/色調・サイズ感の 7 観点をチェックし、不明点がなくなるまで繰り返し呼び出して最終プロンプトを組み立てます。
- `generate_image`: プロンプトから画像を生成します。
- `edit_image`: アップロード済みの画像をプロンプトで編集します。オプションのマスクを利用できます。マスク形式等の要件は画像 API に従ってください。
- `transform_image`: アップロード済みの画像に sharp の操作を適用します。クライアントが操作と引数を指定します。サーバー内で AI による引数の生成は行いません。
- `get_image_info`: アップロード済みの画像のメタデータを取得します。

生成・AI編集の `n` は画像枚数を指定する任意項目です。指定する場合は **1〜4 の整数**で、`0` は受け付けません。LiteLLM などのクライアントが `0` を既定値として送る場合は、`1` に変更するか、`n` 自体を省略してください。省略時は画像 API 側の既定値が使われます。

生成・編集結果はアップロード済み画像の URL 配列（`urls`）として返します。stdio MCP は HTTP 応答ではないため、HTTP リダイレクトではなく URL をツール結果として返します。クライアント側で URL を開いてください。

加工・編集対象は、設定されたアップローダーの参照 URL またはファイル名に限ります。ローカル画像は別の方法でアップロードし、得られた URL をツールに渡してください。任意の外部 URL やリダイレクトは受け付けません。

### sharp 加工の例

```json
{
  "image": "example.png",
  "operations": [
    { "type": "resize", "width": 640 },
    { "type": "grayscale" }
  ],
  "output": { "format": "webp", "quality": 80 }
}
```

対応操作は `resize`、`extract`、`rotate`、`flip`、`flop`、`blur`、`sharpen`、`grayscale`、`modulate`、`extend`、`composite`、`trim`、`autoOrient` です。形式変換と圧縮設定は `output` で指定します。操作は指定順に実行されます。引数の詳細は MCP クライアントが取得する入力スキーマを参照してください。

入力画像は最大 25 MiB、40 メガピクセル、幅・高さそれぞれ最大 10000 ピクセル、操作は最大 20 個です。アニメーション・複数ページ画像は未対応です。画像形式を維持できない場合は `output.format` の指定が必要です。


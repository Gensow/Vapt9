# Vapt9 Browser v0.1.0 — GitHub Pages upload package

## GitHub Pagesで公開する手順

1. ZIPを展開します。
2. 展開したフォルダの**中身すべて**を、GitHubリポジトリのルート (`/`) にアップロードします。
   - `index.html` がリポジトリ直下にあることを確認してください。
   - `vapt9-browser` という親フォルダを作って、その中にまとめて置かないでください。
3. GitHubリポジトリの **Settings → Pages** を開きます。
4. **Build and deployment → Source** で **Deploy from a branch** を選びます。
5. Branchを `main`、Folderを `/(root)` にして **Save** します。
6. Pagesのデプロイ完了後、表示されたサイトURLを開きます。

## 実行に必要なファイル

- `index.html`
- `app.js`
- `styles.css`
- `vapt9-engine.js`

この4ファイルは同じフォルダ（GitHub Pagesの公開ルート）に置いてください。パスは相対指定なので、Project PagesのURL (`https://<user>.github.io/<repo>/`) でも動作する構成です。

## テスト・開発用ファイル

- `vapt9-engine.test.js` と `package.json` はNode.jsで自動テストを実行するためのファイルです。GitHub Pagesでゲームを表示するだけなら必須ではありません。
- `test-results.txt` は前回のテスト結果の記録です。
- `README.md` はこの公開手順と仕様メモです。
- `.nojekyll` はGitHub PagesのJekyll処理を無効化するための空ファイルです（今回の構成では必須ではありません）。

## ローカルでの起動

このゲームはJavaScript ES Modulesを使用するため、`index.html` を `file://` で直接開かず、HTTPサーバー経由で開いてください。

```bash
python -m http.server 8000
```

その後 `http://localhost:8000` を開きます。

## 現在の対戦方式と制限

これは**1台の端末・1つのブラウザ画面を複数人で共有するローカル対戦版**です。GitHub Pagesで公開すると、友人も同じページを開いて各自の端末で独立したゲームを開始できますが、別々の端末同士で同じ対戦を共有するオンライン同期機能はありません。

Cのカードで確認した山札情報は画面に表示されるため、同じ画面を共有する場合は他プレイヤーにも見えます。秘密情報を保ったまま別端末で対戦するには、個人別画面とサーバー通信の実装が必要です。

GitHub Pagesの公開サイトはインターネット上で閲覧可能です。個人情報や秘密情報をリポジトリに含めないでください。

# hey-bb

[English](README.md)

「ヘイ、ビービー」と呼びかけると、Handsfreeで音声通話を始められます。マイクを使うPCでBBデスクトップのウィンドウを開いておけば、別のアプリで作業している間も使えます。

## インストール

Linux、Windows、macOSの[BBデスクトップ](https://getbb.app/download) 0.51以降で使えます。

```sh
bb plugin install "git:https://github.com/MugiSus/hey-bb.git@^0.5.0"
```

BBの **Settings → Installed plugins → Hey BB → Voice activation** を開き、**Listen on this desktop** を選んでマイクの使用を許可します。Handsfreeのインストールを求められたら **Install Handsfree & enable** を選び、[Handsfree](https://github.com/swairshah/bb-handsfree/tree/v0.1.6) でRealtimeモデルとOpenAIの認証を設定してください。

ZIPから導入する場合は、[リリースページ](https://github.com/MugiSus/hey-bb/releases)からプラグインのZIPとチェックサムを取得します。照合してから使い続ける場所に展開し、親フォルダで `bb plugin install ./hey-bb` を実行してください。ソースから導入する場合は、リポジトリ内で `npm ci --ignore-scripts`、次に `bb plugin install .` を実行します。

旧版（`wake-bb`）から移行する場合は、新版（`hey-bb`）の待機を始める前に旧版を無効にしてください。設定はプラグインIDごとに保存されます。

## 使い方

「ヘイ、ビービー」と呼びかけると、認識したところで音が鳴ります。Handsfreeの通話がつながったら話してください。通話の開始時と返答の後は、次に話し始めるまで5秒待ちます。そのまま黙っていると通話が終わり、また呼びかけられる状態に戻ります。

「バイバイ」「じゃあね」と言うと通話が終わります。Handsfreeの停止ボタンでも通話を終了できます。

呼びかけの待機を止めるときは、hey-bbの設定で **Listen for the wake word** をオフにしてください。

待機中の音声はPC内で処理します。hey-bbは録音や文字起こしを保存しません。通話中の音声はHandsfreeからOpenAIに送信されます。Hey BBは起動した通話を特定するため、会話本文を含むことがあるHandsfreeのセッション記録を参照します。

## 設定とトラブルシューティング

通常はHandsfreeに設定したプロンプトを使います。呼びかけて始めた通話だけ指示を変えたい場合は、**Hey BB → Configuration** で **Use Handsfree prompt** をオフにし、指示を入力してください。入力欄からフォーカスを外すと保存されます。次の呼びかけから適用されます。

待機に使うマイクは **Microphone** で選べます。呼びかけを拾いにくいときは **Detection threshold** を下げ、誤って起動することが多いときは上げてください。次の発話を待つ時間も設定で調整できます。

反応しないときは `bb hey-bb status` で待機状態を確認してください。マイクへのアクセスがブロックされていたら、OSの設定でBBにマイクを許可して **Retry** を選びます。起動音が鳴っても通話が始まらない場合は、BBの入力画面を開き、Handsfreeのボタンから通話を開始できるか確認してください。

上記のGitコマンドで導入した場合、**Automatically install patch releases** をオンにすると0.5系の更新を自動で受け取れます。手動で更新するには `bb plugin update hey-bb` を実行します。

[開発への参加](CONTRIBUTING.md) · [リリース手順](RELEASING.md) · [音声認識モデルとライセンス](model/README.md)

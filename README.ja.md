# wake-bb

BBデスクトップを開いて「**ヘイ、ビー、ビー**」と呼びかけると、Handsfreeの通話が始まります。125ミリ秒間隔で短いクリック音が2回鳴ってから話してください。クリック音の後、または返答が終わってから5秒以内に話すと通話を続けられます。そのまま黙っていると通話が終了し、次の呼びかけを待ちます。

## インストール

[BBデスクトップ](https://getbb.app/download) 0.51以降、プラグインSDK 0.6.216以降を対象としています。Windows・Linux・macOSで同じコードを使います。[BB本体の動作条件](https://github.com/get-bb/bb#use-bb)もご確認ください。Windows版とLinux版のBBはアルファ版で、ネイティブWindowsにはGit for Windowsが必要です。

### 自動更新を使う場合

次のコマンドで、[GitHub Releases](https://github.com/MugiSus/wake-bb/releases) の0.2系からBBと互換性のある版を導入できます。

```sh
bb plugin install "git:https://github.com/MugiSus/wake-bb.git@^0.2.1"
```

**Settings → Installed plugins → wake-bb → Automatically install patch releases** をオンにします。初期値はオフです。BBが定期的に調べた更新候補を15分ごとに確認し、現在と同じメジャー・マイナー番号で、指定範囲内の新しい安定版だけを適用します。通話中は次の機会まで待ちます。更新したプラグインにもBBへの広いアクセス権があります。

`bb wake-bb updates` で自動更新の有効状態を確認できます。手動で確認する場合は `bb plugin outdated`、適用には `bb plugin update wake-bb` を使います。

### ZIPで導入する場合

同じリリースの `wake-bb-X.Y.Z.zip` と `SHA256SUMS` をダウンロードします。ハッシュを照合したらZIPを展開し、展開された `wake-bb` フォルダを保存したい場所に置きます。その親フォルダで次のコマンドを実行し、内容を確認してインストールします。BBはこのフォルダを使い続けます。

```sh
bb plugin install ./wake-bb
```

ZIPやローカルフォルダ、固定タグ、ブランチから導入した場合は自動更新されません。ZIPの更新時は別のフォルダに新版を展開してその場所から再インストールできます。プラグインを削除すると設定や保存ファイルも削除されます。

GitHubが自動生成するソースZIPには依存ファイルがありません。ソースコードからの導入方法は[英語版](README.md#install)に記載しています。キー割り当てやPython、録音コマンドの設定は不要です。

## 初回設定

1. マイクを使うPCのBBデスクトップで **Settings → Installed plugins → wake-bb → Voice activation** を開きます。初回通知の **Set up** からも開けます。
2. **Listen on this desktop** を選びます。Handsfreeが未導入の場合、**Install Handsfree & enable** で、[swairshah氏のHandsfree 0.1.6](https://github.com/swairshah/bb-handsfree/tree/v0.1.6)を導入できます。BBのプラグインにはコンピューターへの広いアクセス権があります。提供元を確認してから選んでください。
3. Handsfreeの設定で、必要に応じてRealtimeモデルとOpenAIの認証を用意します。対応するCodexのサインインまたはAPIキーを使えます。設定後にwake-bbに戻り、案内に沿って待機を開始します。
4. OSでBBにマイクの使用を許可します。通常は既定マイクが使われます。**Wake microphone** で待機に使うマイクを変更できます。通話中のマイクはHandsfree側の設定です。

BBデスクトップのウィンドウを開いたまま使ってください。別のアプリを使っていても待機できます。すべてのウィンドウを閉じた状態やスリープ中は起動できません。Web版とモバイル版では待機しません。別のPCに切り替える場合は、切り替え先で **Move listening to this desktop** を選びます。

## 声で通話を終了する

v0.2.2から、「hey bb」で始めた通話中に「バイバイ」「じゃあね」「ありがとう」などを単独で言うと、アシスタントの返答後に「通話を終了しますか？」と表示します。端末内に対応する読み上げ音声がある場合は、声でも案内します。

- 次の発話で **「終了」** と言うか、**終了** ボタンを押すと通話を終了します。
- ほかの話を始めるか **続ける** を押すと、確認を取り消します。
- 確認中は無音タイマーを一時停止します。返事がない場合は10秒で確認を取り消し、通常の無音待ちを最初から始めます。初期設定ではその後さらに5秒間発話がないと通話を終了します。

**Confirm spoken goodbyes** をオフにすると、終了フレーズの判定を停止します。通常の無音タイマーと手動停止はそのまま使えます。手動で開始した通話は対象外です。

## 調整と停止

- 誤起動が多いときは **Detection threshold** を上げ、反応しにくいときは下げます。初期値は0.10です。
- **Pause before replying** は、話が途切れてから返答を始めるまでの時間です。初期値は3,000ミリ秒です。
- **Wait for speech** は、起動音や返答の後で次の発話を待つ時間です。初期値は5,000ミリ秒です。
- 通話はHandsfreeの停止ボタンで終了できます。呼びかけの待機を止めるには **Stop listening** を選びます。

## 音声とログ

待機中の音声は端末内で処理します。wake-bbは録音や文字起こしを保存しません。誤検出の場合も通話が始まることがあります。通話中の音声はHandsfreeからOpenAIに送られ、セッション履歴はHandsfreeが管理します。

`bb wake-bb status` で待機状態と現在の設定、`bb wake-bb devices` で応答したデスクトップが備える機能、`bb wake-bb prepare` で同梱ファイルの状態を確認できます。誤検出の確認には `bb plugin logs wake-bb` を使います。マイクの許可を変更した後は **Retry** を選んでください。旧版のPulseAudio機器名が残っている場合は、**Microphone** 欄を空にすると既定入力に戻ります。

# Wake-word model

These are the English BPE keyword-spotting files from [sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01](https://github.com/k2-fsa/sherpa-onnx/releases/download/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2). The [model card by pkufool](https://www.modelscope.cn/models/pkufool/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01/resolve/master/README.md) lists [Apache License 2.0](LICENSE).

The archive's SHA-256 is `f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a`. The files retain their original bytes. The three ONNX filenames omit `-epoch-12-avg-2-chunk-16-left-64.int8` before the extension. The server checks the file hashes before serving the model. Run `bb wake-bb prepare` to check the installed copy.

The detector uses [@sherpaw/kws 0.3.0](https://www.npmjs.com/package/@sherpaw/kws/v/0.3.0), distributed under Apache License 2.0. Wake-bb specifies pronunciation tokens separately in [wake-keywords.txt](../wake-keywords.txt). The license in this folder covers the model.

# 独立测试

将满足本插件版本约束的 `shiori_sdk` wheel 放入 wheelhouse，然后在插件副本目录运行以下命令。

```sh
uv venv .venv --python 3.12
uv pip install --python .venv --find-links /absolute/path/to/wheelhouse --refresh-package shiori-sdk ".[test]"
uv run --no-project --python .venv python -m pytest -c pyproject.toml tests
```

测试仅安装 SDK testing 和本插件依赖，使用受控 HTTP 运输层及合成 WAV，不依赖宿主或桌宠。它守住角色声音隔离、普通设置读取隐藏凭据、编辑读取已保存的 Key、真实 HTTP 协议、错误及大小/超时边界、文件隔离和卸载清理。

前端并列测试守住角色卡片设置隔离、试听停止/切换的迟到结果及原生播放所有权。协议与组件测试不能替代真实账号 TTS/ASR、Electron 原生试听和音质验收。

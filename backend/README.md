# HSR V2 backend 最終版
請閱讀上一層 README.md 及 Documentation/HSR_V2_API_Spec.md。唯一入口 app:app；建議指令：
```cmd
.venv\Scripts\python.exe -c "from waitress import serve; from app import app; serve(app, host='127.0.0.1', port=5000)"
```
複製設定範本前先使用 setup_env.py；不要覆蓋已驗證的 .env 或分享其內容。

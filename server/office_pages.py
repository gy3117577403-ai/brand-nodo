"""Server-rendered office login and password forms."""

from html import escape


def form(page, message=""):
    changing = page == "password"
    title = "修改密码" if changing else "登录工作台"
    fields = (
        '<label>当前密码<input name="password" type="password" autocomplete="current-password" required></label>'
        '<label>新密码<input name="new_password" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>'
        '<label>确认新密码<input name="confirmation" type="password" autocomplete="new-password" minlength="12" maxlength="128" required></label>'
        if changing else
        '<label>工号<input name="username" autocomplete="username" maxlength="64" required autofocus></label>'
        '<label>密码<input name="password" type="password" autocomplete="current-password" maxlength="128" required></label>'
    )
    feedback = f'<p role="status">{escape(message)}</p>' if message else ""
    return f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{title} · NODO</title>
  <link rel="stylesheet" href="/workbench-theme.css">
  <style>
    @font-face {{ font-family: NODO; src: url(/assets/brand/space-grotesk-nodo-700.woff2); font-weight: 700; }}
    body {{ box-sizing: border-box; display: grid; place-items: center; margin: 0; padding: 24px;
      min-height: 100vh; background: var(--canvas); color: var(--text);
      font: 14px/1.55 "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif; }}
    main {{ box-sizing: border-box; width: min(100%, 390px); padding: clamp(24px, 6vw, 38px);
      background: var(--raised); border: 1px solid var(--line); border-radius: 14px; }}
    .brand {{ font: 700 29px/1.1 NODO, system-ui, sans-serif; letter-spacing: -0.05em; }}
    h1 {{ font-size: 21px; margin: 20px 0; }}
    p {{ color: var(--secondary); }}
    form, label {{ display: grid; gap: 8px; }}
    form {{ gap: 15px; }}
    input, button {{ box-sizing: border-box; width: 100%; padding: 10px 12px;
      font: inherit; border-radius: 7px; }}
    input {{ background: var(--background); color: var(--text); border: 1px solid var(--line, #929ca9); }}
    button {{ background: var(--accent, #2d5ac7); color: white; border: 0; font-weight: 600; cursor: pointer; }}
    :focus-visible {{ outline: 2px solid var(--focus, #4979e3); outline-offset: 2px; }}
    .signout {{ margin-top: 16px; }}
    .signout button {{ color: var(--secondary); background: transparent; }}
  </style>
</head>
<body>
  <main>
    <div class="brand">NODO</div>
    <h1>{title}</h1>
    {feedback}
    <form action="{"/account/password" if changing else "/login"}" method="post">
      {fields}
      <button type="submit">{ "保存密码" if changing else "登录" }</button>
    </form>
    {'<form class="signout" action="/logout" method="post"><button>退出登录</button></form>' if changing else ''}
  </main>
</body>
</html>""".encode("utf-8")

"""
Verificação em navegador real (Chromium headless) da Etapa 1.

Uso (opcional, requer Python + Playwright):
    pip install playwright && playwright install chromium
    python3 tests/browser_check.py

Sobe um servidor local temporário, abre o jogo em vários cenários
(desktop, celular em paisagem/retrato, armazenamento bloqueado, aba oculta,
redimensionamento) e imprime PASS/FAIL para cada critério. Salva capturas de
tela em tests/screenshots/.
"""

import functools
import http.server
import socketserver
import threading
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "screenshots"
SHOTS.mkdir(parents=True, exist_ok=True)

results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS  " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail else ""))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


def attach_logging(page, errors, failed):
    page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("requestfailed", lambda r: failed.append(r.url))
    page.on("response", lambda r: failed.append(f"{r.status} {r.url}") if r.status >= 400 else None)


def stats(page):
    return page.evaluate("() => ({...window.wrmt.game.stats, paused: window.wrmt.game.paused})")


def main():
    httpd, port = start_server()
    base = f"http://127.0.0.1:{port}/index.html"

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ------------------------------------------------------------
        # 1. Desktop
        # ------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1366, "height": 768})
        page = ctx.new_page()
        errors, failed = [], []
        attach_logging(page, errors, failed)
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(2200)
        s = stats(page)
        check("desktop: abre sem erros no console", not errors, "; ".join(errors)[:200])
        check("desktop: nenhum arquivo falhou ao carregar (404 etc.)", not failed, "; ".join(failed)[:200])
        check("desktop: lógica a ~60 ticks/s", 57 <= s["tps"] <= 63, f"tps={s['tps']}")
        check("desktop: renderização ativa", s["fps"] >= 30, f"fps={s['fps']}")
        page.screenshot(path=str(SHOTS / "desktop-1366x768.png"))

        # Tamanho: redimensionar a janela
        before = page.evaluate("() => ({w: wrmt.renderer.cssWidth, s: wrmt.renderer.scale})")
        page.set_viewport_size({"width": 900, "height": 600})
        page.wait_for_timeout(300)
        after = page.evaluate("() => ({w: wrmt.renderer.cssWidth, s: wrmt.renderer.scale, cw: document.getElementById('game').width})")
        check("desktop: redimensiona ao mudar a janela", after["w"] == 900 and after["s"] < before["s"], f"{before} -> {after}")

        # Gestos bloqueados
        gestures = page.evaluate(
            """() => {
              const e = new MouseEvent('contextmenu', {cancelable: true, bubbles: true});
              document.getElementById('game').dispatchEvent(e);
              const cs = getComputedStyle(document.body);
              return {ctx: e.defaultPrevented, touch: cs.touchAction, sel: cs.userSelect,
                      vp: document.querySelector('meta[name=viewport]').content};
            }"""
        )
        check("gestos: menu de contexto bloqueado", gestures["ctx"])
        check("gestos: touch-action none e sem seleção", gestures["touch"] == "none" and gestures["sel"] == "none", str(gestures))
        check("gestos: viewport sem zoom", "user-scalable=no" in gestures["vp"] and "viewport-fit=cover" in gestures["vp"])

        # Pausa por aba oculta
        page.set_viewport_size({"width": 1366, "height": 768})
        page.wait_for_timeout(300)
        page.evaluate(
            """() => {
              Object.defineProperty(document, 'hidden', {value: true, configurable: true});
              document.dispatchEvent(new Event('visibilitychange'));
            }"""
        )
        t0 = stats(page)
        page.wait_for_timeout(1500)
        t1 = stats(page)
        check("aba oculta: jogo pausa", t1["paused"] and t1["ticks"] == t0["ticks"], f"ticks {t0['ticks']} -> {t1['ticks']}")
        page.evaluate(
            """() => {
              Object.defineProperty(document, 'hidden', {value: false, configurable: true});
              document.dispatchEvent(new Event('visibilitychange'));
            }"""
        )
        page.wait_for_timeout(1000)
        t2 = stats(page)
        gained = t2["ticks"] - t1["ticks"]
        check("aba visível: retoma sem salto de tempo", not t2["paused"] and 40 <= gained <= 70, f"+{gained} ticks em ~1 s")

        # Persistência de ajustes
        page.click("#btn-mode")
        page.click("#btn-diff")
        mode_before = page.inner_text("#d-mode")
        diff_before = page.inner_text("#d-diff")
        boots_before = int(page.text_content("#d-boots"))
        page.reload()
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 5")
        page.wait_for_timeout(400)
        mode_after = page.inner_text("#d-mode")
        diff_after = page.inner_text("#d-diff")
        boots_after = int(page.text_content("#d-boots"))
        check("ajustes: modo de ataque persiste após recarregar", mode_before == mode_after == "Guiado (B)", f"{mode_before} / {mode_after}")
        check("ajustes: dificuldade persiste após recarregar", diff_before == diff_after == "Difícil", f"{diff_before} / {diff_after}")
        check("ajustes: contador de aberturas persiste", boots_after == boots_before + 1, f"{boots_before} -> {boots_after}")
        check("armazenamento: indica que os dados persistem", "persiste" in page.text_content("#d-storage"))

        page.click("#btn-reset")
        check(
            "ajustes: restaurar padrões volta ao modo tradicional e dificuldade normal",
            page.inner_text("#d-mode") == "Tradicional (A)" and page.inner_text("#d-diff") == "Normal",
        )
        page.click("#diag-toggle")
        check("painel: botão oculta o diagnóstico", page.is_hidden("#diag-body"))
        page.click("#diag-toggle")
        check("painel: botão mostra o diagnóstico de novo", page.is_visible("#diag-body"))
        ctx.close()

        # ------------------------------------------------------------
        # 2. Celular em paisagem (iPhone 14 Pro Max aprox.)
        # ------------------------------------------------------------
        ctx = browser.new_context(
            viewport={"width": 932, "height": 430},
            device_scale_factor=3,
            is_mobile=True,
            has_touch=True,
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        )
        page = ctx.new_page()
        errors, failed = [], []
        attach_logging(page, errors, failed)
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(2200)
        m = page.evaluate(
            """() => {
              const r = wrmt.renderer, c = document.getElementById('game');
              const a = r.worldToScreen(0,0), b = r.worldToScreen(1280,720);
              return {css: [r.cssWidth, r.cssHeight], px: [c.width, c.height], dpr: r.dpr, dev: r.deviceDpr,
                      a, b, overlay: getComputedStyle(document.getElementById('rotate-overlay')).display,
                      fs: !document.getElementById('btn-fullscreen').hidden};
            }"""
        )
        s = stats(page)
        check("celular paisagem: sem erros no console", not errors, "; ".join(errors)[:200])
        check("celular paisagem: canvas ocupa a tela", m["css"] == [932, 430], str(m["css"]))
        check("celular paisagem: densidade limitada a 2 (poupa bateria)", m["dev"] == 3 and m["dpr"] == 2 and m["px"] == [1864, 860], str(m))
        check("celular paisagem: arena inteira visível", m["a"]["x"] >= 0 and m["a"]["y"] >= 0 and m["b"]["x"] <= 932 and m["b"]["y"] <= 430)
        check("celular paisagem: aviso de girar oculto", m["overlay"] == "none", m["overlay"])
        check("celular paisagem: lógica a ~60 ticks/s", 57 <= s["tps"] <= 63, f"tps={s['tps']}")

        # Painel começa recolhido em tela baixa; a arena aparece inteira
        check("celular paisagem: diagnóstico começa recolhido", page.is_hidden("#diag-body") and page.is_visible("#diag-toggle"))
        page.screenshot(path=str(SHOTS / "celular-paisagem-recolhido-932x430.png"))
        page.tap("#diag-toggle")
        check("celular paisagem: toque no botão abre o diagnóstico", page.is_visible("#diag-body"))

        # Tamanho dos alvos de toque
        boxes = {}
        for sel in ["#btn-mode", "#btn-diff", "#btn-reset", "#diag-toggle", "#btn-fullscreen"]:
            if page.is_visible(sel):
                boxes[sel] = page.locator(sel).bounding_box()
        small = {k: v["height"] for k, v in boxes.items() if v["height"] < (36 if k == "#diag-toggle" else 40)}
        check("celular: botões com altura de toque >= 40 px (36 px no botão de ocultar)", not small, str(small) or str({k: round(v['height']) for k, v in boxes.items()}))

        # Toque real nos botões
        page.tap("#btn-mode")
        check("celular: toque troca o modo de ataque", page.inner_text("#d-mode") == "Guiado (B)")
        page.tap("#btn-reset")
        page.screenshot(path=str(SHOTS / "celular-paisagem-932x430.png"))

        # Painel não cobre o centro da arena
        panel = page.locator("#diag").bounding_box()
        check("celular: painel de diagnóstico não passa de 40% da largura", panel["x"] + panel["width"] <= 932 * 0.4, f"fim em x={panel['x'] + panel['width']:.0f}")
        check("celular: painel aberto cabe na tela e usa no máximo 62% da altura", panel["y"] + panel["height"] <= 430 * 0.62, f"altura={panel['height']:.0f} de 430")
        page.screenshot(path=str(SHOTS / "celular-paisagem-painel-aberto-932x430.png"))

        # Retrato: aviso + pausa
        page.set_viewport_size({"width": 430, "height": 932})
        page.wait_for_timeout(500)
        portrait = page.evaluate("() => ({o: getComputedStyle(document.getElementById('rotate-overlay')).display, paused: wrmt.game.paused})")
        t0 = stats(page)
        page.wait_for_timeout(1000)
        t1 = stats(page)
        check("celular retrato: mostra aviso de girar", portrait["o"] == "flex", str(portrait))
        check("celular retrato: jogo pausado", portrait["paused"] and t1["ticks"] == t0["ticks"], f"ticks {t0['ticks']} -> {t1['ticks']}")
        page.screenshot(path=str(SHOTS / "celular-retrato-430x932.png"))

        page.set_viewport_size({"width": 932, "height": 430})
        page.wait_for_timeout(1200)
        s2 = stats(page)
        check("celular: voltar à paisagem retoma o jogo", not s2["paused"] and s2["ticks"] > t1["ticks"])
        ctx.close()

        # ------------------------------------------------------------
        # 3. Celular pequeno (Android compacto) e tablet
        # ------------------------------------------------------------
        for label, vp, dsf in [("celular-real-800x360", {"width": 800, "height": 360}, 3), ("android-740x360", {"width": 740, "height": 360}, 2.75), ("tablet-1024x768", {"width": 1024, "height": 768}, 2)]:
            ctx = browser.new_context(viewport=vp, device_scale_factor=dsf, is_mobile=True, has_touch=True)
            page = ctx.new_page()
            errors = []
            attach_logging(page, errors, [])
            page.goto(base)
            page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
            page.wait_for_timeout(1500)
            m = page.evaluate("() => { const r = wrmt.renderer; const a = r.worldToScreen(0,0), b = r.worldToScreen(1280,720); return {a, b}; }")
            ok = m["a"]["x"] >= 0 and m["a"]["y"] >= 0 and m["b"]["x"] <= vp["width"] and m["b"]["y"] <= vp["height"]
            check(f"{label}: arena inteira visível, sem erros", ok and not errors, "; ".join(errors)[:150])
            if vp["height"] <= 400:
                page.tap("#diag-toggle")
                pb = page.locator("#diag").bounding_box()
                check(f"{label}: painel aberto cabe inteiro e usa até 62% da altura", pb["y"] + pb["height"] <= vp["height"] * 0.62, f"altura={pb['height']:.0f} de {vp['height']}")
            page.screenshot(path=str(SHOTS / f"{label}.png"))
            ctx.close()

        # ------------------------------------------------------------
        # 4. Armazenamento bloqueado (modo privado agressivo)
        # ------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1100, "height": 560})
        ctx.add_init_script(
            """
            Object.defineProperty(window, 'localStorage', {
              get() { throw new DOMException('bloqueado', 'SecurityError'); }
            });
            """
        )
        page = ctx.new_page()
        errors = []
        attach_logging(page, errors, [])
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(600)
        check("sem localStorage: abre sem erros", not errors, "; ".join(errors)[:200])
        check("sem localStorage: avisa que só usa memória", "memória" in page.text_content("#d-storage"), page.text_content("#d-storage"))
        page.click("#btn-mode")
        check("sem localStorage: ajustes ainda funcionam na sessão", page.inner_text("#d-mode") == "Guiado (B)")
        ctx.close()

        # ------------------------------------------------------------
        # 5. Dados corrompidos no localStorage
        # ------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 1100, "height": 560})
        ctx.add_init_script(
            """
            localStorage.setItem('wrmt:settings', '{lixo');
            localStorage.setItem('wrmt:bootCount', JSON.stringify({v: 1, d: 'abc'}));
            """
        )
        page = ctx.new_page()
        errors = []
        attach_logging(page, errors, [])
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(400)
        check("dados corrompidos: abre normal com padrões", not errors and page.inner_text("#d-mode") == "Tradicional (A)" and page.text_content("#d-boots") == "1", "; ".join(errors)[:200])
        ctx.close()

        # ------------------------------------------------------------
        # 6. CPU lenta (4x): a lógica não pode ficar para trás
        # ------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 932, "height": 430}, device_scale_factor=3, is_mobile=True, has_touch=True)
        page = ctx.new_page()
        client = ctx.new_cdp_session(page)
        client.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(2500)
        s = stats(page)
        check("CPU 4x mais lenta: lógica segue a ~60 ticks/s", 55 <= s["tps"] <= 63, f"tps={s['tps']} fps={s['fps']} descartados={s['droppedTicks']}")
        ctx.close()

        # ------------------------------------------------------------
        # 7. Erro fatal exibe mensagem
        # ------------------------------------------------------------
        ctx = browser.new_context(viewport={"width": 900, "height": 500})
        page = ctx.new_page()
        page.goto(base)
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.evaluate("() => { wrmt.scenes.current.update = () => { throw new Error('erro simulado'); }; }")
        page.wait_for_timeout(400)
        check("erro em cena: mostra tela de erro e para o loop", page.is_visible("#fatal") and not page.evaluate("() => wrmt.game.running"))
        check("erro em cena: mensagem do erro aparece", "erro simulado" in page.inner_text("#fatal"))
        ctx.close()

        browser.close()

    httpd.shutdown()

    failed_n = [r for r in results if not r[1]]
    print()
    print(f"{len(results) - len(failed_n)} de {len(results)} verificações passaram")
    sys.exit(1 if failed_n else 0)


if __name__ == "__main__":
    main()

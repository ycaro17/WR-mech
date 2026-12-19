"""
Verificação em navegador real (Chromium) dos controles da Etapa 2.

Uso (opcional, requer Python + Playwright):
    python3 tests/browser_controls.py

Emula toques reais com o protocolo do Chrome (Input.dispatchTouchEvent), o que
permite vários dedos ao mesmo tempo. Imprime PASS/FAIL por critério e salva
capturas em tests/screenshots/.
"""

import functools
import http.server
import math
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "screenshots"
SHOTS.mkdir(parents=True, exist_ok=True)

results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS  " if ok else "FAIL  ") + name + (f"  [{detail}]" if detail else ""))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(Quiet, directory=str(ROOT))
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]


class Touch:
    """Vários dedos via CDP. Cada dedo tem um id estável."""

    def __init__(self, page, cdp):
        self.page, self.cdp, self.points = page, cdp, {}

    def _send(self, kind):
        pts = [{"x": x, "y": y, "id": i, "radiusX": 1, "radiusY": 1, "force": 1} for i, (x, y) in self.points.items()]
        self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})

    def down(self, i, x, y):
        self.points[i] = (x, y)
        self._send("touchStart")
        self.page.wait_for_timeout(45)

    def move(self, i, x, y, settle=45):
        self.points[i] = (x, y)
        self._send("touchMove")
        self.page.wait_for_timeout(settle)

    def up(self, i):
        # touchEnd lista só o dedo que foi solto; os outros continuam ativos.
        x, y = self.points.pop(i)
        self.cdp.send(
            "Input.dispatchTouchEvent",
            {"type": "touchEnd", "touchPoints": [{"x": x, "y": y, "id": i, "radiusX": 1, "radiusY": 1, "force": 1}]},
        )
        self.page.wait_for_timeout(45)

    def cancel(self):
        self.points.clear()
        self.cdp.send("Input.dispatchTouchEvent", {"type": "touchCancel", "touchPoints": []})
        self.page.wait_for_timeout(60)


def state(page):
    return page.evaluate(
        """() => {
          const i = wrmt.input;
          return { move: {...i.move}, held: {...i.held}, counts: {...i.counts},
                   last: i.lastEvent ? {...i.lastEvent} : null,
                   aims: JSON.parse(JSON.stringify(i.aims)), facing: {...i.facing},
                   latency: {...i.latency}, dropped: wrmt.game.stats.droppedTicks };
        }"""
    )


def center(page, sel):
    r = page.evaluate(
        """(sel) => { const b = document.querySelector(sel).getBoundingClientRect();
                      return [b.left + b.width/2, b.top + b.height/2, b.width, b.height]; }""",
        sel,
    )
    return r


def open_page(browser, w, h, dsf=3, query="", mobile=True, **kw):
    ctx = browser.new_context(
        viewport={"width": w, "height": h}, device_scale_factor=dsf, is_mobile=mobile, has_touch=mobile, **kw
    )
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(f"{BASE}{query}")
    page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
    page.wait_for_timeout(300)
    cdp = ctx.new_cdp_session(page) if mobile else None
    return ctx, page, cdp, errors


def rects_overlap(a, b):
    """Os botões são círculos: compara a distância entre os centros com a soma dos raios."""
    ax, ay = a[0] + a[2] / 2, a[1] + a[3] / 2
    bx, by = b[0] + b[2] / 2, b[1] + b[3] / 2
    return math.hypot(ax - bx, ay - by) < (a[2] + b[2]) / 2


BASE = ""


def main():
    global BASE
    httpd, port = start_server()
    BASE = f"http://127.0.0.1:{port}/index.html"

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ------------------------------------------------------------
        # 1. Layout dos controles em várias telas (DOM real)
        # ------------------------------------------------------------
        for (w, h, dsf) in [(932, 430, 3), (800, 360, 3), (740, 360, 2.75), (844, 390, 3), (1024, 768, 2)]:
            ctx, page, cdp, errors = open_page(browser, w, h, dsf)
            boxes = page.evaluate(
                """() => Object.fromEntries(['attack','skill1','skill2','skill3','target','cancel'].map(id => {
                    const b = document.querySelector(`[data-control=${id}]`).getBoundingClientRect();
                    return [id, [b.left, b.top, b.width, b.height]]; }))"""
            )
            names = list(boxes)
            inside = all(
                b[0] >= -0.5 and b[1] >= -0.5 and b[0] + b[2] <= w + 0.5 and b[1] + b[3] <= h + 0.5 for b in boxes.values()
            )
            overlaps = [
                (a, b) for i, a in enumerate(names) for b in names[i + 1:] if rects_overlap(boxes[a], boxes[b])
            ]
            sizes_ok = boxes["attack"][2] >= 56 and all(boxes[k][2] >= 46 for k in names if k != "attack")
            check(f"{w}x{h}: controles visíveis, dentro da tela, sem sobreposição, >= 46 px",
                  inside and not overlaps and sizes_ok and not errors,
                  f"sobrepostos={overlaps} erros={errors[:1]}")
            if (w, h) == (932, 430):
                page.screenshot(path=str(SHOTS / "etapa2-controles-932x430.png"))
            ctx.close()

        # ------------------------------------------------------------
        # 2. Joystick analógico (toque real)
        # ------------------------------------------------------------
        ctx, page, cdp, errors = open_page(browser, 932, 430)
        t = Touch(page, cdp)
        R = page.evaluate("() => wrmt.controls.getLayout().joystick.radius")
        ox, oy = 150, 300

        def mag_at(dx, dy):
            t.down(1, ox, oy)
            t.move(1, ox + dx, oy + dy)
            s = state(page)
            t.up(1)
            return s["move"]

        samples = [(f, mag_at(R * f, 0)["magnitude"]) for f in (0.05, 0.15, 0.3, 0.5, 0.75, 1.0)]
        mags = [m for _, m in samples]
        check("analógico (toque): dentro da zona morta não move", mags[0] == 0, f"magnitudes={['%.2f' % m for m in mags]}")
        check("analógico (toque): intensidade cresce de forma progressiva", all(b > a for a, b in zip(mags[1:], mags[2:])) and mags[1] < mags[2] , f"{['%.2f' % m for m in mags]}")
        check("analógico (toque): meio raio NÃO dá velocidade máxima", 0.05 < mags[3] < 0.45, f"meio raio = {mags[3]:.2f}")
        check("analógico (toque): raio completo dá velocidade máxima", mags[5] > 0.98, f"raio completo = {mags[5]:.2f}")

        straight = mag_at(R * 0.6, 0)["magnitude"]
        d = R * 0.6 / math.sqrt(2)
        dg = mag_at(d, d)
        check("diagonal natural: mesma intensidade de um movimento reto", abs(dg["magnitude"] - straight) < 0.02 and abs(abs(dg["x"]) - abs(dg["y"])) < 0.02,
              f"reto={straight:.3f} diagonal={dg['magnitude']:.3f} x={dg['x']:.3f} y={dg['y']:.3f}")
        dg2 = mag_at(R * 1.5, R * 1.5)
        check("diagonal completa tem comprimento 1 (não 1,41)", abs(dg2["magnitude"] - 1) < 0.02, f"{dg2['magnitude']:.3f}")
        ang = mag_at(R * 0.8 * math.cos(math.radians(20)), R * 0.8 * math.sin(math.radians(20)))
        check("direção livre: 20° continua 20° (sem encaixe em 8 direções)",
              abs(math.degrees(math.atan2(ang["y"], ang["x"])) - 20) < 1.5,
              f"{math.degrees(math.atan2(ang['y'], ang['x'])):.1f}°")

        t.down(1, ox, oy)
        t.move(1, ox + R * 0.5, oy)
        t.up(1)
        s = state(page)
        check("soltar o joystick zera o movimento na hora", s["move"]["magnitude"] == 0)
        check("soltar o joystick esconde a base", page.evaluate("() => !document.querySelector('.ctl-stick').classList.contains('active')"))

        # joystick flutuante: base nasce onde o dedo toca e acompanha além do raio
        t.down(1, 300, 250)
        t.move(1, 300 + R * 2.2, 250)
        base = page.evaluate("() => { const b = document.querySelector('.ctl-stick').getBoundingClientRect(); return [b.left + b.width/2, b.top + b.height/2]; }")
        s = state(page)
        check("joystick flutuante: base acompanha o dedo além do raio e mantém intensidade 1",
              abs(base[0] - (300 + R * 1.2)) < 2 and s["move"]["magnitude"] > 0.98, f"base x={base[0]:.0f}")
        page.screenshot(path=str(SHOTS / "etapa2-joystick.png"))
        t.up(1)

        # velocidade do personagem acompanha a intensidade
        def travel(frac, ms=500):
            page.evaluate("() => { const p = wrmt.scenes.current.p; p.x = p.px = 400; p.y = p.py = 360; }")
            t.down(1, ox, oy)
            t.move(1, ox + R * frac, oy, settle=ms)
            x1 = page.evaluate("() => wrmt.scenes.current.p.x")
            t.up(1)
            return x1 - 400

        half, full = travel(0.55), travel(1.0)
        check("velocidade proporcional à intensidade (meio < máximo)", 0 < half < full * 0.5, f"meio={half:.0f} máx={full:.0f}")
        ctx.close()

        # ------------------------------------------------------------
        # 3. Multi-toque, mira, cancelar, lançamento rápido
        # ------------------------------------------------------------
        ctx, page, cdp, errors = open_page(browser, 932, 430)
        t = Touch(page, cdp)
        ax, ay, _, _ = center(page, "[data-control=attack]")
        q = center(page, "[data-control=skill1]")
        w_ = center(page, "[data-control=skill2]")
        e_ = center(page, "[data-control=skill3]")
        cx_, cy_, _, _ = center(page, "[data-control=cancel]")

        t.down(1, 150, 300)
        t.move(1, 150 + R * 0.9, 300)
        t.down(2, ax, ay)
        t.down(3, q[0], q[1])
        t.move(3, q[0], q[1] - 60)
        s = state(page)
        check("multi-toque: mover + atacar + mirar ao mesmo tempo",
              s["move"]["magnitude"] > 0.5 and s["held"]["attack"] and s["held"]["skill1"] and s["aims"]["skill1"]["active"],
              f"mov={s['move']['magnitude']:.2f} atk={s['held']['attack']} Q={s['held']['skill1']}")
        check("mira por arrasto: arrastar para cima aponta para cima", s["aims"]["skill1"]["dirY"] < -0.99 and 0.3 < s["aims"]["skill1"]["power"] < 0.8,
              f"dir=({s['aims']['skill1']['dirX']:.2f},{s['aims']['skill1']['dirY']:.2f}) alcance={s['aims']['skill1']['power']:.2f}")
        check("cancelar aparece durante a mira", page.evaluate("() => document.querySelector('.ctl-cancel').classList.contains('show')"))
        page.screenshot(path=str(SHOTS / "etapa2-multitoque-mira.png"))
        t.move(3, q[0] - 50, q[1] - 50)
        t.up(3)
        s = state(page)
        check("soltar a habilidade lança na direção arrastada", s["counts"]["skill1"] == 1 and s["last"]["type"] == "cast" and s["last"]["dirX"] < -0.6 and s["last"]["dirY"] < -0.6 and not s["last"]["quick"],
              f"{s['last']}")
        check("lançar não solta o joystick nem o ataque", s["move"]["magnitude"] > 0.5 and s["held"]["attack"])
        check("cancelar some depois de soltar", page.evaluate("() => !document.querySelector('.ctl-cancel').classList.contains('show')"))
        t.up(2)
        t.up(1)

        # cancelar: arrastar até o botão e soltar
        before = state(page)["counts"]
        t.down(1, w_[0], w_[1])
        t.move(1, w_[0] - 20, w_[1] - 40)
        t.move(1, cx_, cy_)
        s = state(page)
        check("arrastar até o cancelar marca a habilidade como cancelando", s["aims"]["skill2"]["cancelling"] and page.evaluate("() => document.querySelector('.ctl-cancel').classList.contains('hot')"))
        page.screenshot(path=str(SHOTS / "etapa2-cancelar.png"))
        t.up(1)
        s = state(page)
        check("soltar sobre o cancelar NÃO lança", s["counts"]["skill2"] == before["skill2"] and s["counts"]["cancel"] == before["cancel"] + 1 and s["last"]["type"] == "cancel", f"{s['last']}")

        # soltar fora do cancelar lança
        t.down(1, w_[0], w_[1])
        t.move(1, w_[0] - 60, w_[1] - 10)
        t.up(1)
        s = state(page)
        check("soltar fora do cancelar lança normalmente", s["counts"]["skill2"] == before["skill2"] + 1 and s["last"]["type"] == "cast")

        # toque rápido
        before = state(page)["counts"]["skill3"]
        t.down(1, e_[0], e_[1])
        t.up(1)
        s = state(page)
        check("toque rápido na habilidade lança na direção da frente", s["counts"]["skill3"] == before + 1 and s["last"]["quick"] is True and s["last"]["power"] == 1, f"{s['last']}")

        # duas habilidades ao mesmo tempo
        t.down(1, q[0], q[1])
        t.move(1, q[0], q[1] - 50)
        t.down(2, e_[0], e_[1])
        t.move(2, e_[0] - 40, e_[1])
        s = state(page)
        check("duas habilidades em mira ao mesmo tempo", s["aims"]["skill1"]["active"] and s["aims"]["skill3"]["active"])
        t.up(1)
        t.up(2)

        # dedo que começa no joystick e passa por cima de um botão continua sendo joystick
        pre = state(page)["counts"]["attack"]
        t.down(1, 150, 300)
        t.move(1, 500, 330)
        t.move(1, ax, ay)
        s = state(page)
        check("dedo do joystick por cima do botão de ataque não ataca", not s["held"]["attack"] and s["counts"]["attack"] == pre and s["move"]["magnitude"] > 0.9)
        t.up(1)

        # dedo no botão de ataque arrastado para o joystick segue segurando o ataque
        t.down(1, ax, ay)
        t.move(1, 200, 300)
        s = state(page)
        check("dedo do ataque arrastado para longe segue segurando o ataque", s["held"]["attack"] and s["move"]["magnitude"] == 0)
        t.up(1)
        s = state(page)
        check("soltar o ataque solta o ataque", not s["held"]["attack"])

        # pointercancel: o sistema rouba o toque
        q_before = state(page)["counts"]["skill1"]
        t.down(1, 150, 300)
        t.move(1, 150 + R, 300)
        t.down(2, ax, ay)
        t.down(3, q[0], q[1])
        t.move(3, q[0], q[1] - 70)
        t.cancel()
        s = state(page)
        check("toque cancelado pelo sistema não deixa entrada travada",
              s["move"]["magnitude"] == 0 and not any(s["held"].values()) and s["last"]["type"] in ("cancel", "release"), f"held={s['held']} mov={s['move']['magnitude']}")
        check("toque cancelado pelo sistema nunca lança", s["counts"]["skill1"] == q_before, f"antes={q_before} depois={s['counts']['skill1']}")

        # aba oculta com ataque e joystick seguros
        t.down(1, 150, 300)
        t.move(1, 150 + R, 300)
        t.down(2, ax, ay)
        page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: true, configurable: true});
                                 document.dispatchEvent(new Event('visibilitychange')); }""")
        page.wait_for_timeout(80)
        s = state(page)
        check("aba oculta solta joystick e botões", s["move"]["magnitude"] == 0 and not any(s["held"].values()))
        page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: false, configurable: true});
                                 document.dispatchEvent(new Event('visibilitychange')); }""")
        t.points.clear()
        page.wait_for_timeout(200)

        # girar para retrato pausa e solta tudo
        t.down(1, 150, 300)
        t.move(1, 150 + R, 300)
        page.set_viewport_size({"width": 430, "height": 932})
        page.wait_for_timeout(300)
        s = state(page)
        check("girar para retrato solta a entrada", s["move"]["magnitude"] == 0)
        t.points.clear()
        page.set_viewport_size({"width": 932, "height": 430})
        page.wait_for_timeout(500)

        # toque nos botões do diagnóstico não aciona o joystick
        tx, ty, _, _ = center(page, "#diag-toggle")
        t.down(1, tx, ty)
        s = state(page)
        t.up(1)
        check("tocar no painel de diagnóstico não aciona o joystick", s["move"]["magnitude"] == 0)

        # sensibilidades
        page.evaluate("() => wrmt.updateSettings({ joystickSensitivity: 1 })")
        R1 = page.evaluate("() => wrmt.controls.getLayout().joystick.radius")
        t.down(1, 150, 300)
        t.move(1, 150 + R1 * 0.5, 300)
        m1 = state(page)["move"]["magnitude"]
        t.up(1)
        page.evaluate("() => wrmt.updateSettings({ joystickSensitivity: 1.6 })")
        t.down(1, 150, 300)
        t.move(1, 150 + R1 * 0.5, 300)
        m2 = state(page)["move"]["magnitude"]
        t.up(1)
        page.evaluate("() => wrmt.updateSettings({ joystickSensitivity: 1 })")
        check("sensibilidade do joystick: mais sensível = mais intensidade com o mesmo deslocamento", m2 > m1 + 0.1, f"1,0x={m1:.2f} 1,6x={m2:.2f}")

        page.evaluate("() => wrmt.updateSettings({ aimSensitivity: 1 })")
        t.down(1, q[0], q[1])
        t.move(1, q[0], q[1] - 40)
        a1 = state(page)["aims"]["skill1"]["power"]
        t.up(1)
        page.evaluate("() => wrmt.updateSettings({ aimSensitivity: 2 })")
        t.down(1, q[0], q[1])
        t.move(1, q[0], q[1] - 40)
        a2 = state(page)["aims"]["skill1"]["power"]
        t.up(1)
        page.evaluate("() => wrmt.updateSettings({ aimSensitivity: 1 })")
        check("sensibilidade da mira: dobrar amplia o alcance do arraste", 1.8 < a2 / a1 < 2.2, f"1x={a1:.2f} 2x={a2:.2f}")

        # latência e estabilidade (mede só o uso intenso, sem as pausas das capturas de tela)
        page.evaluate("() => { wrmt.input.resetLatency(); window.__dropped0 = wrmt.game.stats.droppedTicks; }")
        for k in range(25):
            t.down(1, 150, 300)
            t.move(1, 150 + 30 + k * 2, 300 + k, settle=20)
            t.down(2, ax, ay)
            t.up(2)
            t.up(1)
        s = state(page)
        lat = s["latency"]
        check("latência interna (chegada ao jogo até o passo de lógica): média <= 17 ms, máx <= 34 ms",
              lat["internal"]["avg"] <= 17 and lat["internal"]["max"] <= 34,
              f"interna: média={lat['internal']['avg']:.1f} ms, máx={lat['internal']['max']:.1f} ms")
        check("latência total (desde o horário do toque no emulador de toque do Chrome): média <= 60 ms",
              lat["avg"] <= 60, f"total: média={lat['avg']:.1f} ms, máx={lat['max']:.1f} ms ({lat['samples']} amostras)")
        st = page.evaluate("() => ({fps: wrmt.game.stats.fps, tps: wrmt.game.stats.tps})")
        dropped = s["dropped"] - page.evaluate("() => window.__dropped0")
        check("sem ticks descartados e 60 ticks/s durante o uso intenso de toque", dropped == 0 and 57 <= st["tps"] <= 63, f"descartados={dropped} tps={st['tps']} fps={st['fps']}")
        check("sem erros no console durante todo o uso de toque", not errors, "; ".join(errors)[:200])
        ctx.close()

        # ------------------------------------------------------------
        # 4. Canhoto, tamanho e transparência (arquitetura de personalização)
        # ------------------------------------------------------------
        ctx, page, cdp, errors = open_page(browser, 932, 430)
        t = Touch(page, cdp)
        right = {k: center(page, f"[data-control={k}]") for k in ("attack", "skill1", "skill2", "skill3", "target")}
        page.evaluate("() => wrmt.updateSettings({ handedness: 'left' })")
        page.wait_for_timeout(100)
        left = {k: center(page, f"[data-control={k}]") for k in ("attack", "skill1", "skill2", "skill3", "target")}
        mirrored = all(abs(left[k][0] - (932 - right[k][0])) < 1 and abs(left[k][1] - right[k][1]) < 1 for k in right)
        check("canhoto: botões espelhados na tela", mirrored)
        zone = page.evaluate("() => { const b = document.querySelector('.ctl-zone').getBoundingClientRect(); return [b.left, b.width]; }")
        check("canhoto: joystick passa para a metade direita", abs(zone[0] - 466) < 1)
        page.screenshot(path=str(SHOTS / "etapa2-canhoto.png"))

        # no canhoto o joystick funciona igual: mesmo vetor para o mesmo gesto
        Rl = page.evaluate("() => wrmt.controls.getLayout().joystick.radius")
        t.down(1, 780, 300)
        t.move(1, 780 + Rl * 0.8, 300 - Rl * 0.3)
        m = state(page)["move"]
        t.up(1)
        check("canhoto: joystick à direita produz o mesmo movimento (direita/cima = x+, y-)", m["x"] > 0.3 and m["y"] < -0.05, f"x={m['x']:.2f} y={m['y']:.2f}")
        ax2, ay2, _, _ = center(page, "[data-control=attack]")
        t.down(1, ax2, ay2)
        h = state(page)["held"]["attack"]
        t.up(1)
        check("canhoto: botão de ataque funciona no lado esquerdo", h)
        s_before = page.evaluate("() => wrmt.store.get('settings').handedness")
        page.reload()
        page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
        page.wait_for_timeout(300)
        check("canhoto: preferência persiste ao recarregar", page.evaluate("() => wrmt.settings.handedness") == "left" and s_before == "left")

        # tamanho e transparência
        page.evaluate("() => wrmt.updateSettings({ handedness: 'right', controlsScale: 1 })")
        w1 = center(page, "[data-control=attack]")[2]
        page.evaluate("() => wrmt.updateSettings({ controlsScale: 1.4 })")
        w2 = center(page, "[data-control=attack]")[2]
        check("tamanho dos controles: 140% aumenta o botão", w2 > w1 * 1.2, f"{w1:.0f} -> {w2:.0f} px")
        page.evaluate("() => wrmt.updateSettings({ controlsScale: 1, controlsOpacity: 0.4 })")
        op = page.evaluate("() => parseFloat(getComputedStyle(document.querySelector('[data-control=skill1]')).opacity)")
        check("transparência dos controles: 40% aplica opacidade", abs(op - 0.4) < 0.02, f"{op}")
        page.evaluate("() => wrmt.updateSettings({ controlsOpacity: 0.8, controlOverrides: { skill1: { dx: 6, dy: 4, scale: 1.3, opacity: 0.5 } } })")
        sk = center(page, "[data-control=skill1]")
        page.evaluate("() => wrmt.updateSettings({ controlOverrides: {} })")
        sk0 = center(page, "[data-control=skill1]")
        check("ajuste individual: posição, tamanho e transparência de um controle", sk[0] < sk0[0] and sk[1] < sk0[1] and sk[2] > sk0[2], f"{sk0[:3]} -> {sk[:3]}")

        # botões de teste do painel de diagnóstico
        page.tap("#diag-toggle") if page.is_hidden("#diag-body") else None
        page.tap("#diag-page")  # página 2
        page.tap("#btn-hand")
        check("painel: botão Mão alterna destro/canhoto", page.evaluate("() => wrmt.settings.handedness") == "left" and "canhoto" in page.inner_text("#d-layout"))
        page.tap("#btn-hand")
        ctx.close()

        # ------------------------------------------------------------
        # 5. Teclado e mouse (desktop)
        # ------------------------------------------------------------
        ctx, page, _, errors = open_page(browser, 1280, 720, 1, mobile=False)
        check("desktop: controles de toque ficam ocultos", page.evaluate("() => !wrmt.controls.visible") and page.is_hidden("#controls"))

        page.evaluate("() => { const p = wrmt.scenes.current.p; p.x = p.px = 640; p.y = p.py = 360; }")
        page.keyboard.down("ArrowRight")
        page.wait_for_timeout(300)
        s = state(page)
        x1 = page.evaluate("() => wrmt.scenes.current.p.x")
        page.keyboard.up("ArrowRight")
        check("teclado: seta para a direita move para a direita com intensidade 1", s["move"]["x"] == 1 and x1 > 640 + 40, f"x={x1:.0f}")
        page.keyboard.down("ArrowRight")
        page.keyboard.down("ArrowDown")
        page.wait_for_timeout(80)
        m = state(page)["move"]
        page.keyboard.up("ArrowRight")
        page.keyboard.up("ArrowDown")
        check("teclado: diagonal normalizada (0,71 por eixo)", abs(m["x"] - 0.7071) < 0.01 and abs(m["y"] - 0.7071) < 0.01)

        page.keyboard.down("Space")
        page.wait_for_timeout(60)
        check("teclado: espaço mantém o ataque", state(page)["held"]["attack"])
        page.keyboard.up("Space")
        check("teclado: soltar espaço solta o ataque", not state(page)["held"]["attack"])

        # mira com mouse + Q
        pp = page.evaluate("() => { const p = wrmt.scenes.current.p; const s = wrmt.renderer.worldToScreen(p.x, p.y); return [s.x, s.y]; }")
        page.mouse.move(pp[0], pp[1] - 150)
        page.keyboard.down("KeyQ")
        page.wait_for_timeout(60)
        aim = page.evaluate("() => wrmt.input.getAim('skill1')")
        page.keyboard.up("KeyQ")
        page.wait_for_timeout(80)
        s = state(page)
        check("teclado+mouse: Q mira para o ponteiro e lança nessa direção", aim["active"] and aim["dirY"] < -0.99 and s["last"]["type"] == "cast" and s["last"]["dirY"] < -0.99 and not s["last"]["quick"], f"{s['last']}")

        page.keyboard.down("KeyW")
        page.keyboard.press("Escape")
        page.keyboard.up("KeyW")
        page.wait_for_timeout(80)
        s = state(page)
        check("teclado: Esc cancela a habilidade segurada (sem lançar)", s["counts"]["skill2"] == 0 and s["last"]["type"] == "cancel")

        # botão direito: ir até o mouse; com habilidade em mira, cancela
        page.evaluate("() => { const p = wrmt.scenes.current.p; p.x = p.px = 300; p.y = p.py = 360; }")
        tgt = page.evaluate("() => { const s = wrmt.renderer.worldToScreen(800, 360); return [s.x, s.y]; }")
        page.mouse.move(tgt[0], tgt[1])
        page.mouse.down(button="right")
        page.wait_for_timeout(500)
        x2 = page.evaluate("() => wrmt.scenes.current.p.x")
        page.mouse.up(button="right")
        check("mouse: botão direito segurado leva o personagem até o ponteiro", x2 > 300 + 80, f"x={x2:.0f}")
        x3 = page.evaluate("() => wrmt.scenes.current.p.x")
        page.wait_for_timeout(200)
        check("mouse: soltar o botão direito para o personagem", abs(page.evaluate("() => wrmt.scenes.current.p.x") - x3) < 1)

        page.keyboard.down("KeyE")
        c0 = state(page)["counts"]["cancel"]
        page.mouse.down(button="right")
        page.mouse.up(button="right")
        page.keyboard.up("KeyE")
        page.wait_for_timeout(80)
        s = state(page)
        check("mouse: botão direito com habilidade em mira cancela a habilidade", s["counts"]["cancel"] == c0 + 1 and s["counts"]["skill3"] == 0)

        page.mouse.move(640, 300)
        page.mouse.down()
        page.wait_for_timeout(60)
        h1 = state(page)["held"]["attack"]
        page.mouse.up()
        check("mouse: botão esquerdo ataca (segurando mantém)", h1 and not state(page)["held"]["attack"])

        # perder o foco solta tudo
        page.keyboard.down("ArrowRight")
        page.keyboard.down("Space")
        page.evaluate("() => window.dispatchEvent(new Event('blur'))")
        page.wait_for_timeout(60)
        s = state(page)
        check("perder o foco da janela solta teclas", s["move"]["magnitude"] == 0 and not s["held"]["attack"])
        page.keyboard.up("ArrowRight")
        page.keyboard.up("Space")
        check("desktop: sem erros no console", not errors, "; ".join(errors)[:200])
        ctx.close()

        # forçar controles de toque no desktop (?touch=1) e desligar (?touch=0)
        ctx, page, _, errors = open_page(browser, 1100, 560, 1, query="?touch=1", mobile=False)
        check("?touch=1 mostra os controles no desktop", page.evaluate("() => wrmt.controls.visible") and page.is_visible("#controls"))
        ctx.close()
        ctx, page, _, errors = open_page(browser, 932, 430, 3, query="?touch=0")
        check("?touch=0 esconde os controles no celular", page.evaluate("() => !wrmt.controls.visible"))
        ctx.close()

        browser.close()

    httpd.shutdown()
    failed = [r for r in results if not r[1]]
    print()
    print(f"{len(results) - len(failed)} de {len(results)} verificações dos controles passaram")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

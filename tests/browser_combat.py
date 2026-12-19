"""
Verificação em navegador real (Chromium) do combate da Etapa 3.

Uso (opcional, requer Python + Playwright):
    python3 tests/browser_combat.py

Usa toques reais (Input.dispatchTouchEvent) e mede os tempos pelo relógio do
próprio jogo (world.time), que avança em passos fixos. Assim as medidas de
ciclo do ataque não dependem da velocidade do computador.
"""

import functools
import http.server
import socketserver
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tests" / "screenshots"
SHOTS.mkdir(parents=True, exist_ok=True)

results = []
BASE = ""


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
    """Vários dedos via CDP; touchEnd lista só o dedo solto."""

    def __init__(self, page, cdp):
        self.page, self.cdp, self.points = page, cdp, {}

    def _pt(self, i, x, y):
        return {"x": x, "y": y, "id": i, "radiusX": 1, "radiusY": 1, "force": 1}

    def _send(self, kind):
        pts = [self._pt(i, x, y) for i, (x, y) in self.points.items()]
        self.cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": pts})

    def down(self, i, x, y, wait=45):
        self.points[i] = (x, y)
        self._send("touchStart")
        self.page.wait_for_timeout(wait)

    def move(self, i, x, y, wait=45):
        self.points[i] = (x, y)
        self._send("touchMove")
        self.page.wait_for_timeout(wait)

    def up(self, i, wait=45):
        x, y = self.points.pop(i)
        self.cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": [self._pt(i, x, y)]})
        self.page.wait_for_timeout(wait)


def center(page, sel):
    return page.evaluate(
        """(sel) => { const b = document.querySelector(sel).getBoundingClientRect();
                      return [b.left + b.width/2, b.top + b.height/2]; }""",
        sel,
    )


def open_page(browser, w=932, h=430, dsf=3, mobile=True, query=""):
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=dsf, is_mobile=mobile, has_touch=mobile)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type in ("error", "warning") else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.goto(f"{BASE}{query}")
    page.wait_for_function("window.wrmt && window.wrmt.game.stats.ticks > 10")
    page.wait_for_timeout(300)
    # Registra todos os eventos do combate, com o tempo do jogo.
    page.evaluate(
        """() => { window.__ev = []; const w = wrmt.scenes.current.world; const orig = w.update.bind(w);
                   w.update = (dt, f) => { const ev = orig(dt, f); for (const e of ev) window.__ev.push(e); return ev; }; }"""
    )
    cdp = ctx.new_cdp_session(page) if mobile else None
    return ctx, page, cdp, errors


def take(page):
    """Devolve e limpa os eventos registrados."""
    return page.evaluate("() => { const e = window.__ev; window.__ev = []; return e; }")


def wait_event(page, kind, timeout=4000):
    page.wait_for_function("(k) => window.__ev.some(e => e.type === k)", arg=kind, timeout=timeout)


def world(page):
    return page.evaluate(
        """() => { const w = wrmt.scenes.current.world, a = w.attack;
                   return { phase: a.phase, stats: {...a.stats}, hp: w.dummies.map(d => d.hp), alive: w.dummies.map(d => d.alive),
                            x: w.player.x, y: w.player.y, sel: w.selector.selectedId,
                            tid: w.resolved.target ? w.resolved.target.id : null, oor: w.resolved.outOfRange,
                            blocked: a.blocked, time: w.time, readyAt: a.readyAt, kills: w.stats.kills,
                            dmg: w.stats.damageDealt, locked: a.movementLocked, proj: w.projectiles.length }; }"""
    )


def of(evs, kind):
    return [e for e in evs if e["type"] == kind]


def reset_world(page, **settings):
    page.evaluate("(s) => { wrmt.resetSettings(); if (Object.keys(s).length) wrmt.updateSettings(s); }", settings)
    page.evaluate("() => { const sc = wrmt.scenes.current; sc.world.reset(); sc.p = sc.world.player; window.__ev = []; }")
    page.wait_for_timeout(120)


def main():
    global BASE
    httpd, port = start_server()
    BASE = f"http://127.0.0.1:{port}/index.html"

    with sync_playwright() as p:
        browser = p.chromium.launch()

        # ------------------------------------------------------------
        # 1. Celular: ataque, cancelamentos e kite com toques reais
        # ------------------------------------------------------------
        ctx, page, cdp, errors = open_page(browser)
        t = Touch(page, cdp)
        ax, ay = center(page, "[data-control=attack]")
        R = page.evaluate("() => wrmt.controls.getLayout().joystick.radius")
        sx, sy = 150, 300

        check("combate: a cena inicial é a de combate, com 3 bonecos vivos",
              page.evaluate("() => wrmt.scenes.currentName") == "combat-test" and world(page)["alive"] == [True, True, True])

        # A. segurar o ataque: cadência e dano
        reset_world(page)
        t.down(2, ax, ay)
        page.wait_for_timeout(2300)
        t.up(2)
        ev = take(page)
        w = world(page)
        fired, starts, hits = of(ev, "attack-fired"), of(ev, "attack-start"), of(ev, "damage")
        gaps = [fired[i + 1]["t"] - fired[i]["t"] for i in range(len(fired) - 1)]
        check("segurar o ataque: dispara a cada ciclo completo (600 ms) no boneco mais próximo",
              len(fired) >= 3 and all(abs(g - 600) <= 20 for g in gaps) and all(s["targetId"] == 1 for s in starts),
              f"disparos={len(fired)} intervalos={[round(g) for g in gaps]}")
        check("segurar o ataque: o dano chega ao boneco (60 por acerto)",
              len(hits) >= 3 and all(h["amount"] == 60 for h in hits) and w["hp"][0] == 600 - 60 * len(hits),
              f"acertos={len(hits)} vida={w['hp'][0]}")
        gap_start_fire = fired[0]["t"] - starts[0]["t"]
        check("o dano sai no fim do wind-up (240 ms)", abs(gap_start_fire - 240) <= 20, f"{gap_start_fire:.0f} ms")
        page.screenshot(path=str(SHOTS / "etapa3-celular.png"))

        # B. modo A: mover no wind-up cancela, sem dano
        reset_world(page, windupOverrideMs=480)
        hp0 = world(page)["hp"][0]
        t.down(2, ax, ay)
        wait_event(page, "attack-start")
        t.down(1, sx, sy)
        t.move(1, sx - R, sy)
        page.wait_for_timeout(120)
        ev = take(page)
        w = world(page)
        c = of(ev, "attack-cancelled")
        check("modo A: andar durante o wind-up cancela o ataque", len(c) >= 1 and c[0]["reason"] == "move" and not of(ev, "attack-fired"),
              f"cancelados={len(c)} disparos={len(of(ev, 'attack-fired'))}")
        check("modo A: ataque cancelado não causa dano nem gasta a recarga", w["hp"][0] == hp0 and w["readyAt"] == 0, f"vida={w['hp'][0]} readyAt={w['readyAt']}")
        check("modo A: com o joystick empurrado e o ataque segurado, o ataque não recomeça", w["blocked"] == "moving" and w["phase"] == "idle")
        t.up(1)
        t.up(2)

        # C. kite: andar na recuperação cancela só a recuperação e não adianta o próximo ataque
        reset_world(page, windupOverrideMs=240, backswingOverrideMs=520)
        t.down(2, ax, ay)
        wait_event(page, "attack-fired")
        t.down(1, sx, sy)
        t.move(1, sx - R, sy)
        wait_event(page, "backswing-cancelled")
        t.up(1)
        page.wait_for_function("window.__ev.filter(e => e.type === 'attack-start').length >= 2", timeout=4000)
        ev = take(page)
        t.up(2)
        starts, bc = of(ev, "attack-start"), of(ev, "backswing-cancelled")
        check("kite: andar depois do disparo cancela a recuperação (e o ataque tinha saído)",
              len(bc) == 1 and 0 < bc[0]["remainingMs"] < 520 and len(of(ev, "attack-cancelled")) == 0,
              f"restavam {bc[0]['remainingMs']:.0f} ms" if bc else "sem evento")
        cycle = starts[1]["t"] - starts[0]["t"]
        check("kite: cancelar a recuperação NÃO adianta o próximo ataque (ciclo = 240 + 520 ms)", abs(cycle - 760) <= 20, f"ciclo = {cycle:.0f} ms")
        check("kite: o personagem andou durante a recuperação", world(page)["x"] < 400 - 5, f"x={world(page)['x']:.0f}")
        page.screenshot(path=str(SHOTS / "etapa3-kite.png"))

        # D. modo B: movimento guardado durante o wind-up
        reset_world(page, attackMode="guided", windupOverrideMs=480, backswingOverrideMs=360)
        t.down(1, sx, sy)
        t.move(1, sx - R, sy)  # joystick já empurrado
        t.down(2, ax, ay)
        wait_event(page, "attack-start")
        w0 = world(page)
        page.wait_for_timeout(150)
        w1 = world(page)
        check("modo B: com o joystick empurrado o ataque começa e o personagem fica parado no wind-up",
              w0["phase"] == "windup" and w1["phase"] == "windup" and abs(w1["x"] - w0["x"]) < 0.01 and w1["locked"],
              f"fase={w1['phase']} dx={w1['x'] - w0['x']:.2f}")
        wait_event(page, "attack-fired")
        ev = take(page)
        fired = of(ev, "attack-fired")[0]
        page.wait_for_timeout(200)
        w2 = world(page)
        check("modo B: o ataque sai, o movimento guardado começa no instante do dano",
              fired["wasBuffered"] and not of(ev, "attack-cancelled") and w2["x"] < w1["x"] - 20,
              f"andou {w1['x'] - w2['x']:.0f} unidades depois do dano")
        t.up(1)
        t.up(2)
        check("modo B: nenhum ataque foi cancelado", world(page)["stats"]["cancelled"] == 0)

        # E. botão Alvo: alternar e toque longo
        reset_world(page)
        tx, ty = center(page, "[data-control=target]")
        seq = []
        for _ in range(4):
            t.down(3, tx, ty)
            t.up(3, wait=70)
            seq.append(world(page)["sel"])
        check("botão Alvo: cada toque alterna, do mais próximo ao mais distante, e volta ao primeiro", seq == [1, 2, 3, 1], f"{seq}")
        check("botão Alvo: fica destacado com alvo mantido", page.evaluate("() => document.querySelector('.ctl-target').classList.contains('selected')"))
        t.down(3, tx, ty)
        page.wait_for_timeout(650)
        t.up(3, wait=80)
        check("botão Alvo: toque longo desmarca o alvo (sem alternar de novo)", world(page)["sel"] is None and not page.evaluate("() => document.querySelector('.ctl-target').classList.contains('selected')"), f"sel={world(page)['sel']}")

        # F. alvo mantido fora do alcance
        reset_world(page)
        for _ in range(3):
            t.down(3, tx, ty)
            t.up(3, wait=70)
        w = world(page)
        check("alvo distante selecionado fica fora de alcance", w["sel"] == 3 and w["oor"] is True and w["tid"] is None)
        check("botão Alvo avisa 'fora de alcance'", page.evaluate("() => document.querySelector('.ctl-target').classList.contains('warn')"))
        t.down(2, ax, ay)
        page.wait_for_timeout(900)
        ev = take(page)
        w = world(page)
        check("alvo mantido fora do alcance: o ataque NÃO sai, mesmo com outro boneco perto",
              not of(ev, "attack-start") and w["blocked"] == "out-of-range" and w["sel"] == 3 and w["hp"][0] == 600,
              f"bloqueio={w['blocked']} vida1={w['hp'][0]}")
        page.screenshot(path=str(SHOTS / "etapa3-alvo-fora.png"))
        t.down(1, sx, sy)
        t.move(1, sx + R, sy)
        page.wait_for_function("wrmt.scenes.current.world.resolved.outOfRange === false", timeout=6000)
        t.up(1)
        page.wait_for_function("window.__ev.some(e => e.type === 'attack-start')", timeout=4000)
        ev = take(page)
        t.up(2)
        check("alvo mantido: ao entrar no alcance o ataque começa nele", of(ev, "attack-start")[0]["targetId"] == 3, f"alvo={of(ev, 'attack-start')[0]['targetId']}")

        # G. morte e renascimento
        reset_world(page)
        page.evaluate("() => { wrmt.scenes.current.world.dummy(1).hp = 120; }")
        t.down(2, ax, ay)
        page.wait_for_function("window.__ev.some(e => e.type === 'dummy-died')", timeout=5000)
        t.up(2)
        ev = take(page)
        died = of(ev, "dummy-died")[0]
        w = world(page)
        check("boneco morre com o dano acumulado", w["alive"][0] is False and w["kills"] == 1)
        page.wait_for_function("window.__ev.some(e => e.type === 'dummy-respawned')", timeout=4000)
        ev2 = take(page)
        back = of(ev2, "dummy-respawned")[0]
        check("boneco renasce com a vida cheia depois de 1,5 s", abs((back["t"] - died["t"]) - 1500) <= 20 and world(page)["hp"][0] == 600, f"{back['t'] - died['t']:.0f} ms")

        # H. heróis e tempos diferentes
        for hero, cycle, range_ok, instant in [("skirmisher", 400, 300, True), ("artillery", 900, 600, False)]:
            reset_world(page, character=hero)
            page.evaluate("(d) => { const w = wrmt.scenes.current.world; const t = w.dummy(1); w.player.x = w.player.px = t.x - d; w.player.y = w.player.py = t.y; }", range_ok - 60)
            t.down(2, ax, ay)
            page.wait_for_timeout(2300)
            t.up(2)
            ev = take(page)
            fired = of(ev, "attack-fired")
            gaps = [fired[i + 1]["t"] - fired[i]["t"] for i in range(len(fired) - 1)]
            dmg = of(ev, "damage")
            ok_instant = (dmg and abs(dmg[0]["t"] - fired[0]["t"]) < 1) if instant else (dmg and dmg[0]["t"] > fired[0]["t"])
            check(f"herói {hero}: ciclo de {cycle} ms e dano {'instantâneo' if instant else 'por projétil'}",
                  len(fired) >= 2 and all(abs(g - cycle) <= 20 for g in gaps) and ok_instant,
                  f"intervalos={[round(g) for g in gaps]}")
        reset_world(page, windupOverrideMs=120, backswingOverrideMs=200)
        t.down(2, ax, ay)
        page.wait_for_timeout(1500)
        t.up(2)
        fired = of(take(page), "attack-fired")
        gaps = [fired[i + 1]["t"] - fired[i]["t"] for i in range(len(fired) - 1)]
        check("ajuste de wind-up (120) e backswing (200) muda o ciclo para 320 ms", len(fired) >= 3 and all(abs(g - 320) <= 20 for g in gaps), f"{[round(g) for g in gaps]}")

        # I. painel de combate (página 3)
        reset_world(page)
        t.down(2, ax, ay)
        page.wait_for_timeout(1500)
        t.up(2)
        if page.is_hidden("#diag-body"):
            page.tap("#diag-toggle")
        page.tap("#diag-page")
        page.tap("#diag-page")
        txt = {k: page.inner_text(f"#d-{k}") for k in ("atk", "timing", "target", "shots", "backs")}
        check("painel de combate (página 3): mostra ataque, ciclo, alvo, disparos e recuperação",
              "disparados" in txt["shots"] and "canceladas" in txt["backs"] and "automático" in txt["target"] and "/" in txt["timing"], str(txt))
        page.tap("#btn-hero")
        check("painel de combate: botão Herói troca o personagem", page.evaluate("() => wrmt.settings.character") == "skirmisher")
        page.screenshot(path=str(SHOTS / "etapa3-painel.png"))
        page.tap("#btn-zero")
        check("painel de combate: Zerar reinicia o treino", world(page)["stats"]["fired"] == 0 and world(page)["hp"] == [600, 600, 600])

        # J. pausa: o relógio do jogo não anda
        reset_world(page)
        t.down(2, ax, ay)
        page.wait_for_timeout(400)
        page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: true, configurable: true});
                                 document.dispatchEvent(new Event('visibilitychange')); }""")
        page.wait_for_timeout(80)
        wa = world(page)
        page.wait_for_timeout(1500)
        wb = world(page)
        page.evaluate("""() => { Object.defineProperty(document, 'hidden', {value: false, configurable: true});
                                 document.dispatchEvent(new Event('visibilitychange')); }""")
        t.points.clear()
        page.wait_for_timeout(300)
        check("aba oculta: o combate pausa (relógio parado) e solta o ataque", wb["time"] == wa["time"] and not page.evaluate("() => wrmt.input.held.attack"))
        wc = world(page)
        check("retomar não causa salto no combate", wc["time"] - wb["time"] < 600, f"+{wc['time'] - wb['time']:.0f} ms de jogo em ~300 ms")

        # K. estabilidade
        reset_world(page)
        d0 = page.evaluate("() => wrmt.game.stats.droppedTicks")
        t.down(2, ax, ay)
        t.down(1, sx, sy)
        for k in range(20):
            t.move(1, sx + (R if k % 2 else -R), sy, wait=60)
        t.up(1)
        t.up(2)
        st = page.evaluate("() => ({tps: wrmt.game.stats.tps, d: wrmt.game.stats.droppedTicks})")
        check("combate intenso: 60 ticks/s e nenhum tick descartado", 57 <= st["tps"] <= 63 and st["d"] == d0, f"tps={st['tps']} descartados={st['d'] - d0}")
        check("celular: sem erros no console durante o combate", not errors, "; ".join(errors)[:200])
        ctx.close()

        # ------------------------------------------------------------
        # 2. Canhoto: botão Alvo espelhado e funcionando
        # ------------------------------------------------------------
        ctx, page, cdp, errors = open_page(browser)
        t = Touch(page, cdp)
        rx, ry = center(page, "[data-control=target]")
        page.evaluate("() => wrmt.updateSettings({ handedness: 'left' })")
        page.wait_for_timeout(100)
        lx, ly = center(page, "[data-control=target]")
        check("canhoto: botão Alvo espelhado", abs(lx - (932 - rx)) < 1 and abs(ly - ry) < 1, f"{rx:.0f} -> {lx:.0f}")
        t.down(3, lx, ly)
        t.up(3, wait=80)
        check("canhoto: botão Alvo alterna o alvo", world(page)["sel"] == 1)
        ctx.close()

        # ------------------------------------------------------------
        # 3. Desktop: Tab, Esc, clique e Espaço
        # ------------------------------------------------------------
        ctx, page, _, errors = open_page(browser, 1280, 720, 1, mobile=False)
        page.keyboard.press("Tab")
        page.wait_for_timeout(60)
        a = world(page)["sel"]
        page.keyboard.press("Tab")
        page.wait_for_timeout(60)
        b = world(page)["sel"]
        page.keyboard.press("Tab")
        page.wait_for_timeout(60)
        c = world(page)["sel"]
        check("teclado: Tab alterna 1 → 2 → 3", (a, b, c) == (1, 2, 3), f"{(a, b, c)}")
        page.keyboard.press("Escape")
        page.wait_for_timeout(60)
        check("teclado: Esc sem habilidade em mira desmarca o alvo", world(page)["sel"] is None)

        pos = page.evaluate("() => { const s = wrmt.renderer.worldToScreen(860, 470); return [s.x, s.y]; }")
        page.mouse.click(pos[0], pos[1])
        page.wait_for_timeout(80)
        check("mouse: clicar num boneco o seleciona", world(page)["sel"] == 2, f"sel={world(page)['sel']}")
        empty = page.evaluate("() => { const s = wrmt.renderer.worldToScreen(300, 600); return [s.x, s.y]; }")
        page.mouse.click(empty[0], empty[1])
        page.wait_for_timeout(80)
        check("mouse: clicar no vazio mantém o alvo selecionado", world(page)["sel"] == 2)

        reset_world(page)
        take(page)
        page.keyboard.down("Space")
        page.wait_for_timeout(1300)
        page.keyboard.up("Space")
        ev = take(page)
        check("teclado: segurar Espaço ataca na cadência do herói", len(of(ev, "attack-fired")) >= 2 and len(of(ev, "damage")) >= 2)

        # kite no teclado: andar com as setas na recuperação
        reset_world(page, backswingOverrideMs=520)
        page.keyboard.down("Space")
        wait_event(page, "attack-fired")
        page.keyboard.down("ArrowLeft")
        wait_event(page, "backswing-cancelled")
        page.keyboard.up("ArrowLeft")
        page.keyboard.up("Space")
        ev = take(page)
        check("teclado: kite (Espaço + seta na recuperação) gera recuperação cancelada", len(of(ev, "backswing-cancelled")) >= 1)
        check("desktop: sem erros no console", not errors, "; ".join(errors)[:200])
        ctx.close()

        browser.close()

    httpd.shutdown()
    failed = [r for r in results if not r[1]]
    print()
    print(f"{len(results) - len(failed)} de {len(results)} verificações do combate passaram")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

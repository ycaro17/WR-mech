/**
 * Gerenciador de cenas.
 *
 * Uma cena é um objeto com este ciclo de vida (todos os métodos opcionais,
 * exceto update e render):
 *
 *   enter(params)        ao entrar na cena
 *   exit()               ao sair (liberar listeners, elementos de HUD, etc.)
 *   update(dt)           passo de lógica fixo; dt em segundos
 *   render(r, alpha)     desenho; alpha = fração do passo atual (0..1)
 *   resize(r)            tela mudou de tamanho
 *   pause()/resume()     jogo pausado ou retomado
 *
 * As cenas são registradas por nome com uma função fábrica. A fábrica recebe
 * o contexto do app (renderizador, armazenamento, ajustes, etc.).
 */

export class SceneManager {
  constructor(app) {
    this.app = app;
    this._factories = new Map();
    this.current = null;
    this.currentName = null;
  }

  register(name, factory) {
    this._factories.set(name, factory);
    return this;
  }

  has(name) {
    return this._factories.has(name);
  }

  change(name, params = {}) {
    const factory = this._factories.get(name);
    if (!factory) throw new Error(`Cena desconhecida: "${name}"`);

    const previous = this.current;
    this.current = null;
    this.currentName = null;
    if (previous && previous.exit) previous.exit();

    const scene = factory(this.app);
    this.current = scene;
    this.currentName = name;
    if (scene.enter) scene.enter(params);
    return scene;
  }

  update(dt) {
    if (this.current) this.current.update(dt);
  }

  render(renderer, alpha) {
    if (this.current) this.current.render(renderer, alpha);
  }

  resize(renderer) {
    if (this.current && this.current.resize) this.current.resize(renderer);
  }

  pause() {
    if (this.current && this.current.pause) this.current.pause();
  }

  resume() {
    if (this.current && this.current.resume) this.current.resume();
  }
}

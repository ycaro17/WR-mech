# Wild Rift Mechanics Trainer

Jogo de treino de mecânica inspirado em League of Legends: Wild Rift. Roda direto no navegador do celular, sem instalação. Treina kite (orb walking), esquiva e precisão de habilidades.

**Estado atual: Etapa 1 (base) concluída.** A base é o loop de jogo, a arena responsiva, o armazenamento de ajustes e a estrutura de cenas. Joystick, combate e modos de treino entram nas próximas etapas.

## Rodar localmente

O jogo usa módulos ES (`import`), que não funcionam abrindo o `index.html` com duplo clique (`file://`). Use um servidor estático local:

```bash
cd wild-rift-trainer
python3 -m http.server 8080
# ou: npm start
```

Abra `http://localhost:8080` no computador.

### Testar no celular (mesma rede Wi-Fi)

1. Descubra o IP do computador (ex.: `192.168.0.15`).
2. Com o servidor rodando, abra `http://192.168.0.15:8080` no navegador do celular.
3. Gire o aparelho para paisagem.

## Publicar no GitHub Pages

1. Crie um repositório no GitHub e envie todos os arquivos desta pasta para a branch `main`.
2. No repositório, vá em **Settings → Pages**.
3. Em **Build and deployment**, escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`, e salve.
4. Em um ou dois minutos o jogo fica em `https://SEU-USUARIO.github.io/NOME-DO-REPOSITORIO/`.

Todos os caminhos do projeto são relativos, então funciona em subpasta. O arquivo `.nojekyll` evita que o GitHub processe os arquivos.

### Instalar como app (opcional)

- **Android (Chrome):** menu ⋮ → *Instalar app* ou *Adicionar à tela inicial*. Abre em tela cheia e paisagem.
- **iPhone (Safari):** botão de compartilhar → *Adicionar à Tela de Início*. O Safari do iPhone não permite tela cheia por botão dentro da página, então o botão "Tela cheia" fica oculto lá. Instalar na tela inicial resolve.

## Testes

```bash
npm test                      # 38 testes de unidade (Node 18+), sem navegador
python3 tests/browser_check.py   # 44 verificações em Chromium real (opcional)
```

A verificação em navegador exige `pip install playwright` e `playwright install chromium`. Ela simula desktop, celular em paisagem e retrato, tablet, armazenamento bloqueado, aba oculta e CPU lenta, e salva capturas em `tests/screenshots/`.

## Estrutura

```
index.html                 página, canvas, HUD e avisos
manifest.webmanifest       instalação como app
css/base.css               tema escuro (azul, dourado, roxo), bloqueios de toque
js/main.js                 ponto de entrada: monta o app e liga eventos do navegador
js/core/game.js            loop com lógica fixa de 60 Hz e pausa por motivos
js/core/scene-manager.js   troca de cenas (enter, exit, update, render)
js/core/storage.js         LocalStorage seguro, com versão e fallback em memória
js/config/balance.js       arena, personagens, dificuldades, ajustes e validação
js/render/renderer.js      canvas responsivo, DPR, câmera e arena em cache
js/scenes/boot-scene.js    cena de teste e painel de diagnóstico (temporário)
tests/                     testes de unidade e verificação em navegador
assets/                    ícones
```

## Como a base funciona

- **Loop:** a lógica roda em passos fixos de 60 por segundo, independente da taxa da tela (60, 90, 120, 144 Hz). A tela é desenhada a cada quadro com interpolação. Se um quadro demora demais, o atraso é descartado em vez de acumulado.
- **Pausa:** o jogo pausa sozinho com a aba oculta ou o celular em retrato, e retoma sem "salto" de tempo.
- **Densidade de pixels:** limitada a 2x para poupar bateria e GPU em telas 3x.
- **Ajustes:** definidos em `SETTINGS_SCHEMA` (`balance.js`) com limites e valores padrão. Qualquer dado salvo corrompido ou fora dos limites é corrigido ao carregar.
- **Cadência de ataque por personagem:** cada personagem em `CHARACTERS` tem seu próprio `windupMs`, `backswingMs` e `attackSpeed`. O jogador pode sobrescrever wind-up e backswing em `windupOverrideMs` e `backswingOverrideMs`. `resolveAttackTiming()` calcula os tempos finais.
- **Modo de wind-up:** `attackMode` aceita `traditional` (A, padrão: mover durante o wind-up cancela o ataque) e `guided` (B: o movimento fica em buffer até o ataque sair). A lógica do ataque em si chega na Etapa 3. Nesta etapa existe só a configuração.

## Painel de diagnóstico

A cena de teste mostra quadros por segundo, ticks de lógica por segundo, tamanho da tela, estado do armazenamento e os ajustes atuais, com botões para trocar modo de ataque (Modo), dificuldade e restaurar padrões (Padrões). Em telas baixas (celular em paisagem) o painel é compacto e começa recolhido. Ele será substituído pelo menu e pela tela de ajustes.

## Próximas etapas

2. Controles (joystick flutuante, botões, multi-touch, teclado e mouse)
3. Personagem e combate base (máquina de estados do ataque, seleção de alvo)
4. Modo Kite com métricas
5. Sistema de habilidades
6. Modo Acertar Skills
7. Modo Esquiva
8. Resultados, notas e tela de ajustes
9. Treinamento completo e treino livre
10. Polimento, áudio e testes em aparelhos

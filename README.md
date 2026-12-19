# Wild Rift Mechanics Trainer

Jogo de treino de mecânica inspirado em League of Legends: Wild Rift. Roda direto no navegador do celular, sem instalação. Treina kite (orb walking), esquiva e precisão de habilidades.

**Estado atual: Etapa 2 (controles) concluída.** Há loop de jogo, arena responsiva, ajustes salvos e os controles completos (joystick analógico, ataque, habilidades com mira por arrasto, cancelar, teclado e mouse). Ainda não há combate nem modos de treino: o ataque e as habilidades só mostram feedback na cena de teste.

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
- **iPhone (Safari):** botão de compartilhar → *Adicionar à Tela de Início*. O Safari do iPhone não permite tela cheia por botão dentro da página, então o botão "Tela cheia" fica oculto lá.

## Controles

### Celular (aparecem em telas de toque)

| Controle | Como funciona |
|---|---|
| **Joystick** | Flutuante: aparece onde o polegar toca, na metade esquerda da tela. A velocidade é analógica: dentro de uma zona morta pequena não move, e a intensidade cresce de forma progressiva até o deslocamento completo. A direção segue o dedo em qualquer ângulo, sem encaixar em 8 direções. Se o dedo passar do raio, a base acompanha. |
| **Ataque** | Botão grande no canto inferior. Segurar mantém o pedido de ataque. |
| **Q, W, E** | Tocar rápido lança na direção da frente. Pressionar e arrastar mira (a distância do arraste define o alcance); soltar lança. |
| **Cancelar** | Aparece durante a mira. Soltar o dedo sobre ele cancela o lançamento. |

Vários dedos funcionam ao mesmo tempo (mover, atacar e mirar juntos). Um dedo continua no controle onde começou, mesmo ao deslizar por cima de outro.

### Teclado e mouse (computador)

| Ação | Tecla |
|---|---|
| Mover | Setas (W é habilidade, por isso o movimento não usa WASD) |
| Atacar | Espaço ou botão esquerdo do mouse (segurar mantém) |
| Habilidades | Q, W, E (segurar mostra a mira apontando para o mouse; soltar lança) |
| Cancelar mira | Esc, ou botão direito com habilidade em mira |
| Ir até o mouse | Segurar o botão direito (sem habilidade em mira) |

As teclas ficam em `KEYMAP`, em `js/config/balance.js`.

Para ver os controles de toque no computador, abra com `?touch=1` na URL (por exemplo `http://localhost:8080/?touch=1`). `?touch=0` força ocultar.

### Cena de teste e painel de diagnóstico

A cena inicial tem um marcador que responde a tudo, com prévia de mira e efeitos. O painel (canto superior esquerdo) tem duas páginas, alternadas pelo botão `1/2`:

- **Página 1:** quadros por segundo, movimento (intensidade e eixos), latência de entrada, contagem de eventos, modo de ataque e dificuldade.
- **Página 2:** tamanho da tela, salvamento, tempos de ataque e o layout dos controles. Os botões **Mão**, **Tamanho** e **Opacidade** trocam destro/canhoto, 80% a 140% e transparência, para validar a personalização.

Latência: o painel mostra o total (a partir do horário que o navegador atribui ao toque) e, entre parênteses, a **interna** (da chegada do evento ao jogo até o passo de lógica que o usa).

## Testes

```bash
npm test                # 87 testes de unidade (Node 18+), sem navegador
npm run test:browser    # 44 + 65 verificações em Chromium real (opcional)
```

A verificação em navegador exige `pip install playwright` e `playwright install chromium`. Ela simula desktop, celular em paisagem e retrato, tablet, multi-toque, armazenamento bloqueado, aba oculta e CPU lenta, e salva capturas em `tests/screenshots/`.

## Estrutura

```
index.html                     página, canvas, controles, HUD e avisos
manifest.webmanifest           instalação como app
css/base.css                   tema escuro (azul, dourado, roxo), bloqueios de toque
css/controls.css               aparência e feedback dos controles de toque
js/main.js                     ponto de entrada: monta o app e liga eventos do navegador
js/core/game.js                loop com lógica fixa de 60 Hz e pausa por motivos
js/core/scene-manager.js       troca de cenas (enter, exit, update, render)
js/core/storage.js             LocalStorage seguro, com versão e fallback em memória
js/core/input.js               entrada unificada: analógico, botões, mira, fila de eventos, teclado e mouse
js/config/balance.js           arena, personagens, dificuldades, ajustes, teclas e constantes dos controles
js/render/renderer.js          canvas responsivo, DPR, câmera e arena em cache
js/ui/controls.js              controles de toque em HTML (Pointer Events, multi-toque)
js/ui/controls-layout.js       layout dos controles como função pura (destro/canhoto, escala, opacidade)
js/scenes/boot-scene.js        cena e painel de diagnóstico da Etapa 1
js/scenes/input-test-scene.js  cena de teste dos controles (inicial)
tests/                         testes de unidade e verificações em navegador
assets/                        ícones
```

## Como a entrada funciona

- **Fila de eventos:** os controles escrevem no `Input` no momento do toque, com o horário do evento. A lógica lê tudo uma vez por passo fixo com `input.poll()`. Um toque mais curto que um quadro nunca se perde.
- **Separação:** `input.js` não conhece a tela nem o lado dos controles. Espelhar para canhotos muda só o layout, e o jogo recebe exatamente o mesmo vetor de movimento e os mesmos eventos.
- **Nada travado:** pausa, troca de aba, girar o celular, perda de foco e `pointercancel` soltam todas as entradas. Habilidades em mira são canceladas, nunca lançadas.

## Personalização dos controles (preparada)

Os ajustes já existem, são salvos e validados; a tela para editá-los virá em etapa futura:

- `handedness`: `right` (padrão) ou `left`. Espelha botões, joystick e zona de toque.
- `controlsScale` (70% a 140%) e `controlsOpacity` (30% a 100%).
- `controlOverrides`: ajuste por controle (`joystick`, `attack`, `skill1`, `skill2`, `skill3`, `cancel`) com `dx`, `dy` (posição), `scale` e `opacity`. `dx` é "para dentro da tela", então vale igual para destros e canhotos.
- `touchControls`: `auto`, `always` ou `never`.
- `joystickSensitivity` e `aimSensitivity`.

## Próximas etapas

3. Personagem e combate base (máquina de estados do ataque, seleção de alvo)
4. Modo Kite com métricas
5. Sistema de habilidades
6. Modo Acertar Skills
7. Modo Esquiva
8. Resultados, notas e tela de ajustes
9. Treinamento completo e treino livre
10. Polimento, áudio e testes em aparelhos

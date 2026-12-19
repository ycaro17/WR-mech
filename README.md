# Wild Rift Mechanics Trainer

Jogo de treino de mecânica inspirado em League of Legends: Wild Rift. Roda direto no navegador do celular, sem instalação. Treina kite (orb walking), esquiva e precisão de habilidades.

**Estado atual: Etapa 3 (combate base) concluída.** Há loop de jogo, arena responsiva, ajustes salvos, controles completos e o ataque básico em fases (wind-up, ponto de dano, backswing) contra 3 bonecos de treino, com seleção de alvo. As habilidades Q, W, E ainda só mostram mira e lançamento (sem dano, Etapa 5), e os modos de treino e as métricas finais vêm nas próximas etapas.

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
| **Alvo** | Toque alterna o alvo (do mais próximo ao mais distante, voltando ao primeiro). Toque longo desmarca. Fica azul com alvo mantido e vermelho quando o alvo mantido está fora de alcance. |

Vários dedos funcionam ao mesmo tempo (mover, atacar e mirar juntos). Um dedo continua no controle onde começou, mesmo ao deslizar por cima de outro.

### Teclado e mouse (computador)

| Ação | Tecla |
|---|---|
| Mover | Setas (W é habilidade, por isso o movimento não usa WASD) |
| Atacar | Espaço ou botão esquerdo do mouse (segurar mantém) |
| Habilidades | Q, W, E (segurar mostra a mira apontando para o mouse; soltar lança) |
| Alternar alvo | Tab |
| Selecionar alvo | Clique do mouse sobre um boneco (e ataca) |
| Cancelar mira / desmarcar alvo | Esc (cancela a habilidade em mira; sem habilidade, desmarca o alvo). O botão direito com habilidade em mira também cancela |
| Ir até o mouse | Segurar o botão direito (sem habilidade em mira) |

As teclas ficam em `KEYMAP`, em `js/config/balance.js`.

Para ver os controles de toque no computador, abra com `?touch=1` na URL (por exemplo `http://localhost:8080/?touch=1`). `?touch=0` força ocultar.

### Cena de teste e painel de diagnóstico

A cena inicial é a de combate (a cena de controles da Etapa 2 abre com `?scene=input-test`). O painel (canto superior esquerdo) tem 3 páginas, alternadas pelo botão `1/3`, e o ícone de quatro cantos alterna a tela cheia:

- **Página 1:** quadros por segundo, movimento (intensidade e eixos), latência de entrada, contagem de eventos, modo de ataque e dificuldade.
- **Página 2:** tamanho da tela, salvamento e o layout dos controles. Os botões **Mão**, **Tamanho** e **Opacidade** trocam destro/canhoto, 80% a 140% e transparência, para validar a personalização.

Latência: o painel mostra o total (a partir do horário que o navegador atribui ao toque) e, entre parênteses, a **interna** (da chegada do evento ao jogo até o passo de lógica que o usa).

## Combate (Etapa 3)

### O ataque em fases

O ataque básico é uma máquina de estados: **preparação (wind-up) → ponto de dano → recuperação (backswing) → pronto.**

| Situação | Resultado |
|---|---|
| Andar durante o wind-up (modo A) | **Ataque cancelado**: não sai dano e **não gasta o tempo de recarga**, então dá para atacar de novo na hora. |
| Wind-up termina | **Ataque disparado**: o projétil sai (ou o dano é instantâneo, no corpo a corpo). |
| Andar durante o backswing | **Recuperação cancelada**: é o orb walking. O personagem anda, mas o próximo ataque só fica pronto depois do ciclo completo. |
| Ficar parado no backswing | O ataque sai, mas o tempo de movimento é perdido (conta como "parado"). |

- O ciclo (wind-up + backswing) conta do **início** do ataque. Cancelar a recuperação libera o movimento, mas **não adianta o próximo ataque**.
- Se o movimento chegar no mesmo passo do ponto de dano, o **dano tem prioridade** (o ataque sai e é a recuperação que é cancelada).
- Movimento só conta como intenção a partir de **10% de intensidade** (`COMBAT.moveIntentThreshold`). Um toque leve no joystick não cancela o ataque.
- **Buffer de 100 ms:** tocar no ataque um instante antes de ficar pronto ainda ataca.
- **Modo A (tradicional, padrão):** o ataque só começa com o joystick solto.
- **Modo B (guiado):** o ataque começa mesmo com o joystick empurrado, o personagem fica parado no wind-up e o movimento guardado começa **no instante do dano**. Soltar o joystick antes do dano descarta o movimento guardado.
- O tempo é medido em milissegundos acumulados: o ponto de dano erra no máximo um passo (16,7 ms).
- Sem alvo ao alcance, o ataque **não começa e o personagem não persegue** (o objetivo é treinar movimento).

### Alvos

- **Automático (padrão):** ataca o boneco vivo mais próximo dentro do alcance.
- **Mantido:** você seleciona um alvo e ele fica selecionado até morrer ou você desmarcar. Fora de alcance, o ataque não sai, mas a seleção continua.
- O alcance é medido até a **borda** do alvo.

### O que a tela mostra

Anel de alcance (dourado; vermelho com alvo mantido fora de alcance), anel no alvo (dourado = vai ser atacado, azul = mantido), barra de vida, números de dano e um aviso do último resultado. Sob o personagem fica a **barra do ataque**: wind-up (dourado), backswing (roxo) e o ponto de dano marcado. Ela continua enchendo se você cancelar a recuperação andando, e a moldura dourada indica "pronto".

### Painel de combate (página 3)

Mostra o estado do ataque e a recarga, o ciclo em ms, o alvo, e contadores: ataques disparados e cancelados, recuperações canceladas e paradas, e tempo ocioso. Os botões **Herói**, **Wind-up** e **Backswing** trocam a cadência para você testar, e **Zerar** reinicia o treino.

Heróis de exemplo (genéricos, só para validar cadências diferentes): Atirador (240/360 ms, projétil), Duelista (150/250 ms, corpo a corpo) e Artilheiro (380/520 ms, projétil lento). Tudo em `CHARACTERS`, em `js/config/balance.js`.

## Testes

```bash
npm test                # 143 testes de unidade (Node 18+), sem navegador
npm run test:browser    # 44 + 65 + 41 verificações em Chromium real (opcional)
```

A verificação em navegador exige `pip install playwright` e `playwright install chromium`. Ela simula desktop, celular em paisagem e retrato, tablet, multi-toque, armazenamento bloqueado, aba oculta, CPU lenta e o combate com toques reais (tempos medidos pelo relógio do jogo), e salva capturas em `tests/screenshots/`.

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
js/systems/attack.js           máquina de estados do ataque (kite, modos A e B, buffer)
js/systems/targets.js          alvo automático, mantido e alternar
js/systems/combat.js           mundo de combate: personagem, bonecos, projéteis, dano
js/systems/movement.js         movimento analógico, travamento do modo guiado
js/systems/collision.js        geometria de colisão (círculos)
js/entities/entities.js        criação de personagem, bonecos e projéteis
js/render/skill-fx.js          prévia de mira e rastros das habilidades
js/scenes/boot-scene.js        cena e painel de diagnóstico (3 páginas)
js/scenes/input-test-scene.js  cena de teste dos controles (`?scene=input-test`)
js/scenes/combat-test-scene.js cena de combate (inicial)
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

4. Modo Kite com métricas
5. Sistema de habilidades
6. Modo Acertar Skills
7. Modo Esquiva
8. Resultados, notas e tela de ajustes
9. Treinamento completo e treino livre
10. Polimento, áudio e testes em aparelhos

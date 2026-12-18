# NTV Playout: instruções para agentes

## Consulte a central antes de mexer

O que já se sabe sobre o **vMix** (API HTTP, estado em XML, inputs, transições, gravação, snapshots, saída SDI, processo
no Windows, spikes) e sobre o **funcionamento deste sistema** (motor, runtime, vigia, rotas, telas, configuração,
instalação, testes, decisões, pendências) está na **central da FECAP (documentação)**, um vault do Obsidian no
repositório `fundacaoecap/central`, **fora deste repositório**. Não é a "central de avisos" (o serviço NTV Avisos, que o
playout usa): "a central", neste arquivo, é sempre a documentação.

```
../central/
```

- Comece por `../central/00 Início.md`, que é o índice.
- A ficha deste sistema é `../central/NTV/Playout.md`: atualize-a quando mudar porta, máquina, rota entre sistemas,
  variável de ambiente ou a forma de implantar.
- Antes de mudar algo que fala com o vMix, leia as notas de `../central/NTV/vMix/` e
  `../central/NTV/Playout/Adaptador do vMix.md`.
- Antes de mudar o vigia, o instalador ou uma regra decidida, leia `../central/NTV/Playout/Vigia do vMix.md`,
  `../central/NTV/Playout/Instalação no Windows.md` e `../central/NTV/Playout/Decisões.md`.

## Mantenha a central atualizada

Quando descobrir algo novo sobre o vMix ou mudar o comportamento do sistema, atualize a nota correspondente no mesmo
trabalho, seguindo `../central/Como manter esta central.md`:
- status **confirmado**, **no código** ou **não verificado**;
- fonte como caminho do repositório;
- valores exatos;
- `atualizado:` no frontmatter.

A central é outro repositório (`fundacaoecap/central`): as mudanças nela têm commit e push próprios, direto na `main` (isso vale
para o repositório da central, não para este).

Se a central não existir na máquina, siga sem ela. A fonte da verdade é o código; os documentos de desenho e o relatório dos
spikes estão em `docs/superpowers/`.

## Regras deste projeto

- Cada correção ou feature na sua própria branch (`fix/…`, `feat/…`, `docs/…`). Nunca commitar direto no `main`.
- Nunca dar push sem pedido explícito.
- Nunca ler nem commitar `api/playout.config.json`, nem logar o token do Telegram.
- Imagens de snapshot nunca vão para o git.
- Testes destrutivos e o ensaio de bancada só numa máquina que não está no ar.
- `api/src/motor` é puro: sem E/S, sem relógio do sistema.
- Textos para o operador em português; os avisos usam `hora()` do motor ("10h47").

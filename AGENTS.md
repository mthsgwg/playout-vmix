# NTV Playout: instruções para agentes

## Consulte o vault antes de mexer

O que já se sabe sobre o **vMix** (API HTTP, estado em XML, inputs, transições, gravação, snapshots, saída SDI, processo
no Windows, spikes) e sobre o **funcionamento deste sistema** (motor, runtime, vigia, rotas, telas, configuração,
instalação, testes, decisões, pendências) está num vault do Obsidian, **fora deste repositório**:

```
../playout-vmix-vault/
```

- Comece por `../playout-vmix-vault/00 Início.md`, que é o índice.
- Antes de mudar algo que fala com o vMix, leia as notas de `vMix/` e `Playout/Adaptador do vMix.md`.
- Antes de mudar o vigia, o instalador ou uma regra decidida, leia `Playout/Vigia do vMix.md`,
  `Playout/Instalação no Windows.md` e `Playout/Decisões.md`.

## Mantenha o vault atualizado

Quando descobrir algo novo sobre o vMix ou mudar o comportamento do sistema, atualize a nota correspondente no mesmo
trabalho, seguindo `../playout-vmix-vault/Como manter este vault.md`:
- status **confirmado**, **no código** ou **não verificado**;
- fonte como caminho do repositório;
- valores exatos;
- `atualizado:` no frontmatter.

O vault fica fora do git deste repositório: as mudanças nele não entram em commit.

Se o vault não existir na máquina, siga sem ele. A fonte da verdade é o código; os documentos de desenho e o relatório dos
spikes estão em `docs/superpowers/`.

## Regras deste projeto

- Cada correção ou feature na sua própria branch (`fix/…`, `feat/…`, `docs/…`). Nunca commitar direto no `main`.
- Nunca dar push sem pedido explícito.
- Nunca ler nem commitar `api/playout.config.json`, nem logar o token do Telegram.
- Imagens de snapshot nunca vão para o git.
- Testes destrutivos e o ensaio de bancada só numa máquina que não está no ar.
- `api/src/motor` é puro: sem E/S, sem relógio do sistema.
- Textos para o operador em português; os avisos usam `hora()` do motor ("10h47").

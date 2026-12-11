# Desenho: Plano 5 — instalar na máquina do vMix e reabrir o vMix

Data: 2026-12-10. Parte da spec `2026-11-25-playout-vmix-design.md` (§7.3 Recuperação de falhas, §9 Arquitetura) e do
relatório dos spikes `docs/superpowers/reports/2026-12-07-spikes-vmix.md` (S3/S6, correções 3, 4 e 5).

## 1. Intenção e porquê

Os Planos 1 a 4 fazem o playout funcionar, mas só rodando à mão (`npm run servico` numa janela de comando). Para o
**ensaio real de um fim de semana** (spec §11, critério 2) e depois para o ar, ele precisa estar instalado na máquina do
vMix como o NTV-GC já está: um serviço do Windows que sobe sozinho, volta sozinho se cair e sobrevive a uma queda de
energia sem ninguém por perto.

Falta também a recuperação que a spec promete (§7.3) e que ainda não existe no código: hoje, se o vMix trava ou fecha
no meio da grade, o serviço só fica tentando os comandos de novo, e o ar fica parado até alguém chegar. Os spikes
mostraram como reabrir o vMix (uma tarefa agendada na sessão do usuário, porque o serviço roda na sessão 0, onde o vMix
não abre) e que a saída SDI nunca volta sozinha depois de reabrir.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Um `setup.ps1` que, rodado uma vez como administrador, deixa a máquina pronta: o serviço `NTV-Playout` na porta 3200,
  as telas, o ffmpeg e o ffprobe, a tarefa que reabre o vMix, o vMix abrindo com o preset no logon, energia sem
  suspensão, e uma lista final do que está certo e do que falta fazer à mão.
- Atualizar com um clique (como o "Atualizar GC") e desinstalar sem perder o banco.
- O serviço **reabre o vMix** quando ele fecha ou trava no meio de uma grade, religa a saída SDI, retoma pelo relógio e
  avisa no Telegram.
- As duas pendências do Plano 4: a rota de prévia que uma página da rede ainda consegue disparar, e o vídeo que não dá
  para ler pulado sem aviso.

**Não-objetivos (Plano 5)**
- Configurar o login automático (precisa da senha do usuário do vMix; o instalador só confere e explica).
- Pacote `.msi` / `.exe`, Node embutido, instalação sem internet de ponta a ponta (veja §4).
- Os ajustes que dependem dos números do ensaio (§10, Plano 6).
- Vigiar o vMix fora de uma grade em andamento (§7.1).

**Anti-objetivos (o que faria o plano falhar mesmo "funcionando")**
- O serviço fechar um vMix que ainda estava mandando imagem, por pressa.
- O instalador quebrar o NTV-GC, que roda na mesma máquina e no mesmo Node.
- O instalador apagar ou reescrever a configuração (com o token do Telegram) ou o banco que já existem.
- O token do Telegram aparecer em log, na tela do instalador ou no repositório.

## 3. Restrições

- **Mesma máquina, mesmo padrão do NTV-GC** (spec §9): `setup.ps1` + NSSM, código baixado do GitHub com `git`, build na
  própria máquina. O Node e o Git já estão lá por causa do NTV-GC.
- **O Node é compartilhado com o NTV-GC.** O instalador **não troca** o Node: trocar a versão maior quebraria o
  `better-sqlite3` do NTV-GC até ele ser reinstalado. Exige Node 20 ou mais novo (o que a API já exige) e para com uma
  mensagem clara se for mais velho. O construtor confere que o build da web (Vite 6) roda nesse mínimo; o Node 22.12 do
  `web/README.md` é só para os testes da web, que não rodam na instalação.
- **O usuário do vMix é uma conta do domínio** (spike S3). O login automático dela é feito com o Autologon da
  Sysinternals; senha que expira ou que o TI troca quebra a volta sozinha.
- **O serviço nunca fecha o vMix sem o caminho de volta** (spike S3): fechar funciona da sessão 0, mas abrir não. Quem
  fecha e abre é a tarefa agendada, na sessão do usuário.
- **Saída SDI:** depois de reabrir, `StartExternal` e conferir `<external>` (spike S6: 0,4 a 3,6 s para ficar `True`).
- **Durante a semana, sem grade armada, o playout não manda nenhum comando ao vMix** (spec §11, critério 6). A reabertura
  só acontece com uma grade em andamento.
- O repositório é público: nada de token, URL do sinal de vida, nome de usuário ou caminho da máquina no Git. Os
  binários (NSSM, ffmpeg) não entram no repositório; são baixados de endereço fixo e conferidos pelo SHA-256.
- Textos para o usuário em português, como no resto do projeto.

## 4. Abordagens consideradas

| | Abordagem | Ganha | Perde | Decisão |
|---|---|---|---|---|
| Instalar | **`setup.ps1` + NSSM, código pelo `git`, build na máquina** (como o NTV-GC) | O operador já conhece; o "Atualizar" é o mesmo gesto; a spec pede o padrão do NTV-GC | Precisa de internet e de Node/Git na máquina (já tem) | **Escolhida** |
| Instalar | Pacote `.exe` (Inno Setup) com Node e build prontos | Instala sem internet | O `better-sqlite3` é nativo e teria que ser compilado para Windows fora da máquina; dois jeitos de atualizar; foge do padrão do NTV-GC | Descartada |
| Reabrir | **Tarefa agendada interativa do usuário do vMix, disparada pelo serviço com `schtasks /run`** | Provada no spike S3 (vMix na área de trabalho, 6,5 s sem vMix) | Precisa do usuário logado (o login automático garante) | **Escolhida** |
| Reabrir | O serviço abre o vMix direto | Mais simples | Não funciona: na sessão 0 o vMix não abre (spike S3) | Descartada |
| Reabrir | Um programa auxiliar iniciado no logon que recebe pedidos do serviço | Responde mais rápido | Mais uma peça para manter viva e vigiar | Descartada |

## 5. O que o usuário decidiu

- O escopo do Plano 5 como proposto em 2026-12-10: o instalador, a reabertura do vMix, a conferência do login
  automático e as duas pendências do Plano 4; os ajustes que dependem do ensaio ficam para um Plano 6.
- O usuário nunca viu o vMix parar de responder e continuar mandando imagem; fica a proposta: **reabrir na hora quando o
  vMix fechou, e esperar 30 s sem resposta quando ele está aberto e mudo** (§7.2).
- A partir de agora cada mudança tem a sua branch (`feat/…`, `fix/…`); o merge no main local segue automático; push só
  quando o usuário pedir. O `atualizar.ps1` traz o que está no `main` do GitHub, então uma versão só chega à máquina
  depois de um push pedido pelo usuário.

## 6. A instalação

### 6.1 Onde fica cada coisa

| O quê | Onde |
|---|---|
| O código (o repositório clonado) | Onde o usuário clonar, por exemplo `C:\ntv\playout-vmix`; os scripts ficam em `deploy\` na raiz do repositório e acham o resto a partir de si mesmos |
| Configuração | `C:\ProgramData\NTV-Playout\playout.config.json` |
| Banco | `C:\ProgramData\NTV-Playout\dados\playout.sqlite` (o padrão `dados/playout.sqlite`, relativo à pasta do serviço) |
| Telas | `C:\ProgramData\NTV-Playout\web` (cópia de `web\dist`, como o `SERVICO.md` já descreve) |
| Snapshots | `C:\ProgramData\NTV-Playout\snapshots` (o padrão `snapshots`, relativo) |
| Logs | `C:\ProgramData\NTV-Playout\logs` (serviço com rotação do NSSM, ~10 MB por arquivo; a tarefa de reabrir escreve o seu) |
| ffmpeg e ffprobe | `C:\ProgramData\NTV-Playout\ffmpeg\bin` |
| NSSM | `deploy\bin\nssm.exe` (baixado, fora do Git) |
| O script que a tarefa roda | `C:\ProgramData\NTV-Playout\reabrir-vmix.ps1` (cópia de `deploy\`, para a tarefa não depender da pasta do código) |

O serviço roda com a pasta de trabalho `C:\ProgramData\NTV-Playout`, `node <repo>\api\dist\main.js --config
C:\ProgramData\NTV-Playout\playout.config.json`. Assim os caminhos relativos padrão (banco, snapshots, `web`) caem todos
em `ProgramData` sem mudar nada na API.

### 6.2 `deploy\setup.ps1`

Roda como administrador, na sessão do usuário do vMix ou de outro administrador. Parâmetros:

- `-UsuarioVmix` — a conta do vMix (`DOMINIO\usuario`); padrão: o usuário logado na área de trabalho.
- `-Preset` — o preset do vMix (`.vmix`); obrigatório só quando a configuração ainda não existe.
- `-ProgramaVmix` — padrão `C:\Program Files (x86)\vMix\vMix64.exe`.
- `-ArquivoFfmpeg`, `-ArquivoNssm` — zip já baixado (máquina sem internet ou site fora do ar); confere o SHA-256 do
  mesmo jeito.

Passos, cada um dizendo o que fez:

1. Confere os pré-requisitos (`node` ≥ 20, `npm`, `git`) e para com o que falta.
2. Cria as pastas de `ProgramData`.
3. Baixa (ou usa o zip dado) o NSSM e o ffmpeg, confere o SHA-256 fixado no script e extrai. Já instalados na versão
   certa: pula.
4. `npm ci` e `npm run build` da API e da web; copia `web\dist` para `ProgramData\NTV-Playout\web` (troca a pasta
   inteira).
5. **Configuração:** se não existe, cria a partir de `api\exemplos\playout.config.json` com os caminhos desta máquina
   (ffmpeg, ffprobe, `vmix.reabrir`, as pastas em `ProgramData`), `telegram` e `sinalDeVida` vazios, e diz que o token e
   a URL do monitor se escrevem à mão (`ENSAIO.md#segredos...`). **Se já existe, não mexe nela**: só lista o que falta
   (por exemplo, `vmix.reabrir` ausente) e como escrever. Em qualquer caso, deixa o arquivo legível só por
   Administradores, SYSTEM e o usuário do vMix (a tarefa de reabrir lê dele o programa e o preset).
6. **Serviço `NTV-Playout`** pelo NSSM, como o NTV-GC: início automático, reinício em 3 s se cair, stdout/stderr nos
   logs com rotação. Reinstalação: para e remove o anterior antes.
7. **Tarefa `PlayoutReabrirVmix`**: usuário do vMix, "executar somente quando o usuário estiver conectado", sem gatilho
   (só disparada pelo serviço), rodando `powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File
   C:\ProgramData\NTV-Playout\reabrir-vmix.ps1 -Config C:\ProgramData\NTV-Playout\playout.config.json -Modo Reabrir`.
   Já existe (a do spike, na máquina de teste): substitui.
8. **vMix no logon — um lançador só.** A tarefa `PlayoutAbrirVmix` (mesmo usuário, interativa, gatilho "ao fazer logon"
   desse usuário) roda o mesmo script com `-Modo Abrir`: abre o vMix com o preset **só se ele não estiver rodando**.
   Assim o logon e a reabertura nunca abrem dois vMix. Antes, o instalador procura outros lançadores do `vMix64.exe`:
   - atalhos na pasta Inicializar do usuário do vMix e na comum: **move** para `C:\ProgramData\NTV-Playout\
     atalhos-antigos\` e diz o que moveu (o desinstalador os devolve);
   - valores `Run` do registro (do usuário e da máquina) e outras tarefas agendadas que abrem o vMix: **não mexe**,
     lista como `ATENÇÃO` para tirar à mão.
9. **Energia:** sem suspensão e sem hibernar na tomada; vídeo nunca desliga (`powercfg`).
10. **Windows Update:** liga a política "não reiniciar sozinho com usuário logado" (`NoAutoRebootWithLoggedOnUsers`). Se
    o domínio controla o Windows Update (política do TI), só avisa.
11. **Sem a janela "parou de funcionar" do Windows** (`Windows Error Reporting`, `DontShowUI` = 1): quando o vMix quebra,
    o processo termina em vez de ficar parado atrás da janela de erro, e o vigia o reabre na hora (§7.2) em vez de
    esperar 30 s.
12. **Firewall:** regra de entrada `NTV-Playout 3200` (TCP 3200, perfis Domínio e Privado, só da sub-rede local), para as
    telas abrirem de outros computadores da rede interna (decisão do Plano 4). Se o domínio controla o firewall e ignora
    regras locais, só avisa. A conferência também aponta uma regra do `node.exe` aberta para o perfil Público (o Node é o
    mesmo do NTV-GC).
13. Atalhos na área de trabalho do usuário do vMix: **Playout** (abre `http://localhost:3200`) e **Atualizar Playout**.
14. Roda a conferência (§6.5) e termina com a lista.

### 6.3 `deploy\reabrir-vmix.ps1` (o que a tarefa roda)

Na sessão do usuário do vMix, por uma das duas tarefas:

1. Lê `vmix.reabrir.programa` e `vmix.reabrir.preset` da configuração.
2. `-Modo Abrir` (logon): se o vMix (o processo com o nome do programa) já está rodando, não faz nada.
   `-Modo Reabrir` (o serviço pediu): se está rodando, fecha à força (`taskkill /F`) e espera ele sumir (até 10 s).
3. Abre o programa com o preset.
4. Escreve cada passo, com hora e modo, em `logs\tarefa\reabrir-vmix.log`, e termina. Esperar a API, religar a SDI e retomar é
   com o serviço (§7).

### 6.4 `deploy\atualizar.ps1` e `deploy\desinstalar.ps1`

**Atualizar** (atalho **Atualizar Playout**, pede administrador):
- **Recusa durante uma grade em andamento** (`GET /api/no-ar` com `fase` `preparo` ou `noAr`), dizendo até quando; com
  `-Forcar`, segue (o serviço reiniciado retoma pelo relógio, mas o ar pode piscar).
- `git fetch` e `git reset --hard origin/main` (como o NTV-GC: a máquina é de operação, não de desenvolvimento), build
  da API e da web, cópia da web, reinicia o serviço, copia de novo o `reabrir-vmix.ps1` e mostra a versão nova
  (`GET /api/saude`). Lembra o Ctrl+F5 nas telas abertas.

**Desinstalar:** para e remove o serviço, apaga as duas tarefas, os atalhos da área de trabalho e a regra do firewall, e
devolve à pasta Inicializar os atalhos que o instalador tinha movido. **Mantém** `C:\ProgramData\NTV-Playout`
(configuração, banco, logs) e as mudanças de energia, de Windows Update e da janela de erro, e diz como desfazê-las.

### 6.5 Conferência da instalação (`deploy\conferir.ps1`)

Roda no fim do `setup.ps1` e sozinha. Cada linha é `OK` ou `ATENÇÃO` com o que fazer:

- o serviço está rodando e `GET /api/saude` responde; `GET /` devolve as telas;
- ffprobe e ffmpeg dos caminhos da configuração rodam (`-version`);
- a configuração tem `vmix.reabrir`, e o programa e o preset existem; o `vmix.url` aponta para esta máquina;
- as duas tarefas existem, são do usuário do vMix e são interativas; a de abrir tem o gatilho de logon;
- nenhum outro lançador do vMix no logon (pasta Inicializar, `Run`, outras tarefas);
- a regra do firewall existe e não há regra do `node.exe` aberta no perfil Público; abrir as telas de outro computador
  fica no roteiro do `deploy\README.md` (o script só testa `localhost`);
- a janela de erro do Windows desligada;
- o login automático está ligado para o usuário do vMix (`Winlogon`: `AutoAdminLogon` = 1 e o `DefaultUserName`); se
  não, os passos do Autologon da Sysinternals e o aviso: **peça ao TI uma senha que não expira para essa conta, ou use
  uma conta local só para o playout**; se der para saber pelo `net user /domain`, diz quando a senha expira;
- o vMix abre no logon com o preset;
- suspensão desligada; política de reinício do Windows Update;
- Telegram e sinal de vida configurados (vazios: `ATENÇÃO`, sem os avisos o fim de semana roda às cegas);
- lembretes que o script não confere: BIOS ligando sozinha quando a energia volta (§7.3 da spec) e o horário ativo do
  Windows Update cobrindo o fim de semana.

O construtor decide o que dessa lógica fica em PowerShell e o que vira código Node testado pelo Jest (por exemplo, a
leitura da configuração). A regra: o PowerShell faz o que é do Windows (NSSM, `schtasks`, registro, ACL, `powercfg`,
download), e a lógica com ramificações vai para onde dá para testar.

### 6.6 Documentação

`deploy\README.md`, para quem instala, no tom do `README-deploy.md` do NTV-GC: pré-requisitos, clonar, instalar,
login automático (passo a passo do Autologon e o aviso da senha), o dia a dia, atualizar, onde estão as coisas, backup do
banco, desinstalar, problemas comuns. O `SERVICO.md` ganha a seção da reabertura (§7) e passa a apontar o
`deploy\README.md` para instalar. O `ENSAIO.md` ganha o passo de testar a reabertura na máquina de teste (fechar o vMix
à mão no meio de uma grade e ver voltar; travar não dá para simular à mão, fica coberto pelos testes).

## 7. Reabrir o vMix (o serviço)

### 7.1 Quando o vigia age

Só com **as três coisas ao mesmo tempo**:
- há uma grade em andamento (o motor existe: do preparo, 10 min antes do primeiro item, até a grade encerrar);
- o operador não assumiu o manual;
- a configuração tem `vmix.reabrir` (sem ele, ninguém vigia: é o caso do Mac e do `npm run ensaio`).

Fora disso o serviço não lê nem manda nada ao vMix, como hoje. Consequência aceita: se o vMix fecha na madrugada entre
duas grades do fim de semana, ele só volta no preparo da próxima grade (o vigia vê o vMix fechado e reabre na hora); até
lá, a Rede Minas fica sem saída. O comutador SDI com detecção de preto (spec §7.3) cobre esse buraco.

No manual, o vigia **não** reabre: o operador pode ter fechado o vMix de propósito. Ele avisa uma vez
("vMix sem resposta; em manual, o playout não reabre").

### 7.2 Como decide

O serviço já lê o estado do vMix a cada 250 ms durante a grade. O vigia olha há quanto tempo foi a última leitura que
deu certo:

- **Sem resposta há 2 s:** confere se o processo do vMix existe (da sessão 0 dá para ver os processos das outras
  sessões) e, se não existe, se o usuário do vMix está logado.
  - **Não existe e o usuário do vMix não está logado** (a máquina acabou de ligar, ou o login automático falhou):
    **espera o login**, sem disparar a tarefa (ela não roda sem o usuário logado) e sem contar tentativa. Passados
    **5 min** assim, avisa uma vez: "o usuário do vMix não entrou: o login automático pode ter falhado; sem vMix, nada vai
    ao ar".
  - **Não existe e o usuário entrou há menos de 60 s:** espera, porque a tarefa de logon está abrindo o vMix. Passados os
    60 s sem o processo, reabre.
  - **Não existe (o vMix fechou ou quebrou)** nos outros casos: reabre na hora.
  - **Existe e abriu há menos de 120 s** (pela hora de início do processo: está carregando o preset): espera, como
    depois de uma reabertura (§7.3, passo 3). Os 30 s abaixo só começam a contar depois disso.
  - **Existe:** espera. Se completar **30 s sem resposta**, reabre (fecha e abre pela tarefa). Se responder antes, nada
    acontece.
- Depois de uma queda de energia no meio da grade, o caminho é: o serviço sobe antes do login e espera; o login
  automático entra; a tarefa de logon abre o vMix; o vigia o vê abrindo e espera a API; quando ela responde com um
  processo novo, religa a SDI e retoma pelo relógio (abaixo). Nenhum vMix é aberto duas vezes nem fechado enquanto
  carrega.
- O vigia guarda o número do processo (PID). Se o vMix volta a responder com **outro** processo (alguém o reabriu à mão,
  ou ele reiniciou sozinho), faz o mesmo que depois de uma reabertura dele: religa a SDI e retoma pelo relógio (§7.3,
  passos 4 a 6).

Os prazos (2 s, 5 min, 60 s, 120 s, 30 s, e os de §7.3) ficam como constantes no código, não na configuração.

Se o vMix tiver uma janela de erro própria (além da do Windows, que o instalador desliga), o processo fica vivo atrás
dela e cai no caso dos 30 s. O ensaio mostra se isso acontece.

### 7.3 A sequência de reabrir

1. Avisa (Telegram e registro da data), no formato da spec §7.2: hora, o que aconteceu, o que o sistema fez, o que está
   no ar. Ex.: "10h48 — vMix sem resposta há 30 s → reabrindo o vMix (tentativa 1); sem vMix, nada vai ao ar até ele
   voltar." / "10h48 — vMix fechou → reabrindo o vMix (tentativa 1)."
2. `schtasks /run /tn <vmix.reabrir.tarefa>`. Falhou (tarefa não existe, usuário não logado): conta como tentativa
   falha, com o motivo no aviso.
3. Espera a API do vMix responder, até **120 s** (spike: 3 a 5 s depois de abrir; um preset grande ou o disco frio podem
   demorar mais).
4. `StartExternal` e confere `<external>` = `True`, até **10 s**; não ligou: manda de novo, mais 10 s; ainda não:
   avisa "saída SDI não religou: confira o vMix" e segue (o resto continua valendo).
5. Pede ao motor que esqueça o que sabia do vMix e refaça o ar pelo relógio (`estadoDesconhecido()`, o mesmo caminho do
   serviço que sobe no meio da grade: refaz a fonte, a gravação e os GCs), e a varredura de órfãos depois do próximo
   tick. As memórias do adaptador sobre inputs que ele criou também são esquecidas.
6. Avisa: "10h49 — vMix reaberto em 42 s, saída SDI religada → no ar: Missa (retomada pelo relógio)."

**Tentativa que falha** (API não voltou em 120 s, ou a tarefa não rodou): a segunda vem logo em seguida. Duas falhas
seguidas: avisa uma vez "vMix não reabriu depois de 2 tentativas; continuo tentando a cada 2 min" e tenta a cada
**2 min** até voltar ou a grade encerrar. Quando volta, o aviso do passo 6 diz quantas tentativas levou.

Enquanto o vigia reabre, o motor segue com os ticks como hoje (os comandos falham sem resposta e são tentados de novo).
Uma reabertura só por vez; um pedido de "Assumir manual" no meio deixa a reabertura em andamento terminar (o vMix volta),
mas não executa o passo 5.

### 7.4 Configuração

```json
"vmix": {
  "url": "http://127.0.0.1:8088",
  "reabrir": {
    "tarefa": "PlayoutReabrirVmix",
    "programa": "C:\\Program Files (x86)\\vMix\\vMix64.exe",
    "preset": "D:\\vMix\\playout.vmix"
  }
}
```

- `reabrir` ausente ou `null`: sem vigia. Com `reabrir`, o `vmix.url` precisa apontar para esta máquina (`127.0.0.1`,
  `localhost` ou o nome dela); senão, erro de configuração na partida (não dá para fechar e abrir o vMix de outra
  máquina).
- O nome do processo vem do nome do arquivo de `programa`.
- A tela **Configurações** mostra o bloco (sem segredos).

### 7.5 O que a tela e a API mostram

- `GET /api/no-ar` ganha `vmix`: `null` sem vigia (fora da grade, manual ou sem `reabrir`); com vigia, `{ situacao:
  'ok' | 'semResposta' | 'esperandoLogin' | 'abrindo' | 'reabrindo' | 'naoReabriu', desde, tentativas }`.
- A tela **No ar** mostra uma faixa vermelha enquanto não está `ok`: "vMix sem resposta desde 10h47", "Esperando o
  usuário do vMix entrar", "O vMix está abrindo", "Reabrindo o vMix (tentativa 2)", "O vMix não reabriu: tentando a cada
  2 min".
- O registro da data guarda os avisos como eventos `aviso` (o caminho que os avisos do motor já usam).

## 8. As pendências do Plano 4

1. **Rota de prévia disparada por outra página da rede.** Toda rota `/api/arquivos*` passa a exigir o cabeçalho
   `X-Playout: 1`; sem ele, 403 com `pedido de outro site recusado`. As telas mandam esse cabeçalho em todos os pedidos
   (no cliente `axios`). Uma página de outro endereço não consegue mandar um cabeçalho próprio sem a permissão (CORS) que
   o serviço não dá. O `SERVICO.md` corrige o texto que exagerava a proteção do `Sec-Fetch-Site` e mostra o `curl` com o
   cabeçalho.
2. **Vídeo que não dá para ler.** Na escolha do episódio de uma pasta (prévia, conferência, armar), um vídeo da pasta
   que não dá para ler (o `stat` falha) faz a escolha falhar com o nome dele e o motivo, em vez de pular para um
   episódio mais antigo em silêncio: armar recusa o item, e a conferência e a prévia mostram o problema. No **Escolher…**
   ele continua fora da lista, e o serviço escreve no log uma vez por arquivo.

## 9. Testes

- **Vigia (Jest, relógio falso, vMix falso):** vMix fechado → reabre na hora; aberto e mudo → reabre aos 30 s e não aos
  29,9; responde aos 29 s → não reabre; manual → não reabre e avisa uma vez; sem motor ou sem `reabrir` → não vigia;
  usuário do vMix não logado → espera sem disparar e avisa só aos 5 min; usuário logado há menos de 60 s → espera, e
  reabre aos 60 s sem processo; processo aberto há menos de 120 s → não conta os 30 s; queda de energia no meio da grade
  (serviço antes do login, login, vMix abrindo, API voltando com outro PID) → nenhuma tarefa disparada, SDI religada e ar
  retomado;
  depois de reabrir → `StartExternal`, conferência do `<external>`, `estadoDesconhecido` e varredura; SDI que não religa
  → aviso e segue; API que não volta em 120 s → segunda tentativa; duas falhas → aviso único e nova tentativa a cada
  2 min; outro PID respondendo → religa e retoma sem disparar a tarefa; a tarefa que falha conta como tentativa.
- **Fim de semana simulado** (o teste de tempo acelerado que já existe): acrescentar "vMix travando" no meio de um item
  gravado e conferir o registro (aviso, reabertura, retomada pelo relógio).
- **Configuração:** `vmix.reabrir` válido, ausente, `null`, campos faltando, `vmix.url` de outra máquina.
- **API e tela:** `vmix` em `/api/no-ar`; a faixa da tela No ar em cada situação; `X-Playout` exigido nas rotas de
  arquivos (com e sem o cabeçalho, e as telas mandando); a escolha do episódio com um vídeo que não dá para ler.
- **Scripts do Windows:** o Mac não roda PowerShell nem `schtasks`. O que for lógica com ramificações vai para Node com
  Jest (§6.5); o resto se confere na máquina de teste por um roteiro no `deploy\README.md` (instalar do zero, reinstalar
  por cima, atualizar, desinstalar, reabrir o vMix fechando-o à mão, abrir as telas de outro computador da rede, e
  reiniciar a máquina no meio de uma grade para ver o vMix voltar pelo login automático com a SDI religada).

## 10. Fica para o Plano 6 (depois do ensaio)

Precisam dos números ou do que o ensaio mostrar:
- pré-carga e posição de retomada pelos números do S2; GC saindo antes do corte;
- "comando de fonte tentado" antes da grade; deduplicação de `observarSinal` pelo `em`;
- `observarFalha` / fim antecipado de arquivo;
- conferência do preset salvo em disco (§7.1 da spec);
- o registro guardar o arquivo em que cada item foi gravado (`filename1`);
- os acabamentos do Plano 4: o gancho comum das duas telas de edição, o Registro com tabelas velhas depois de uma
  leitura que falha, a dica âmbar da reserva na tela No ar.

## 11. Deixado ao construtor

- Os SHA-256 e as versões fixadas do NSSM (2.24) e do ffmpeg (uma versão "essentials" estável, de endereço que não
  muda), e de onde baixar.
- Onde o vigia mora (`runtime/` ou um adaptador novo) e como ele recebe o PID e dispara a tarefa (portas injetadas, para
  testar com falsos).
- O texto exato dos avisos, seguindo o formato da spec §7.2.
- Como o `setup.ps1` cria a configuração nova a partir do exemplo sem estragar o JSON (o PowerShell 5.1 reformata e
  escapa acentos no `ConvertTo-Json`).
- O que da conferência da instalação fica em Node.

## 12. Decisões minhas (para o usuário revisar)

- **Prazos:** 2 s para olhar o processo, 30 s para fechar um vMix aberto e mudo, 120 s esperando a API, 10 s + 10 s pela
  SDI, nova tentativa a cada 2 min depois de duas falhas.
- **Só com grade em andamento** e fora do manual (§7.1); o buraco da madrugada fica com o comutador SDI.
- **Outro PID respondendo** é tratado como reabertura (religa a SDI e retoma).
- **A configuração existente nunca é reescrita** pelo instalador; ele só diz o que falta.
- **A configuração fica legível só por Administradores, SYSTEM e o usuário do vMix**, por causa do token.
- **O instalador muda energia e a política de reinício do Windows Update**, dizendo o que mudou; o desinstalador não
  desfaz, só explica como.
- **Atualizar recusa durante uma grade em andamento**, a menos que se force.
- **Sem atalho "Reiniciar Playout"** (o NTV-GC tem): reiniciar no meio da grade pisca o ar; quem precisar usa o
  `services.msc`.
- **O vMix no logon por uma tarefa que só abre se ele não estiver aberto**, no lugar do atalho na pasta Inicializar do
  spike (que o instalador move para `atalhos-antigos`), para o logon e a reabertura nunca abrirem dois vMix.
- **Depois de ligar a máquina, o vigia espera o login** e o vMix abrindo (até 60 s depois do login, até 120 s
  carregando) antes de reabrir; avisa aos 5 min sem login.
- **A janela "parou de funcionar" do Windows desligada** na máquina toda, para um vMix que quebra ser reaberto em ~7 s e
  não em ~40 s.
- **Firewall aberto na porta 3200 só para a sub-rede local**, nos perfis Domínio e Privado. Se a rede da emissora tem
  mais de uma sub-rede (outro andar, por exemplo), as telas não abrem de lá até alguém alargar a regra.
- **Vídeo ilegível na pasta faz a escolha do episódio falhar** (antes, era pulado em silêncio).

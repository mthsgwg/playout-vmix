# Instalar o NTV Playout na máquina do vMix (Windows)

O playout roda na própria máquina do vMix, como o NTV-GC: um serviço do Windows (`NTV-Playout`) que sobe sozinho
quando a máquina liga, reinicia sozinho se cair e serve as telas em `http://localhost:3200`. Duas tarefas agendadas
abrem o vMix na sessão do usuário dele: uma no logon e outra quando o serviço pede (o vMix fechou ou travou no meio de
uma grade).

Este guia é para quem instala. O que o serviço faz está em [`api/SERVICO.md`](../api/SERVICO.md).

## Pré-requisitos (instalar uma vez)

1. **Node.js 20 ou mais novo** — https://nodejs.org (marque "Add to PATH"). É o mesmo do NTV-GC: o instalador não
   instala nem troca o Node. Se a máquina sai para a internet por um proxy, a central de avisos pede o **24.6 ou mais
   novo** (veja [A central de avisos](#a-central-de-avisos-e-o-proxy)).
2. **Git** — https://git-scm.com.
3. **O vMix** instalado (o padrão é `C:\Program Files (x86)\vMix\vMix64.exe`), com o preset do playout salvo (por
   exemplo `D:\vMix\playout.vmix`) e a API web ligada (Settings > Web Controller > "Enable Web Controller"). Os inputs
   fixos do preset são os do [ensaio](../api/ENSAIO.md#2-preparar-o-vmix).
4. **A conta do vMix** (a do domínio, `DOMINIO\usuario`), que fica logada na máquina o tempo todo, e a senha de um
   **administrador** da máquina.

## Clonar

Abra o **PowerShell como Administrador** (botão direito no menu Iniciar > "Windows PowerShell (Admin)") e clone o
repositório numa pasta própria, por exemplo `C:\ntv\playout-vmix`:

```powershell
git clone https://github.com/mthsgwg/playout-vmix.git C:\ntv\playout-vmix
```

**Clone de um PowerShell de administrador** (elevado), e não de um comum. O serviço roda o código desta pasta como
SYSTEM, e o instalador a tranca: só SYSTEM e Administradores escrevem nela. Mas o dono de uma pasta sempre pode mudar
as permissões dela. Clonada de um PowerShell elevado, a dona é o grupo Administradores; clonada de um comum, a dona é a
sua conta, e qualquer programa que rode com ela, mesmo sem elevar, poderia destrancar a pasta e trocar o código que o
SYSTEM roda.

## Instalar

Na área de trabalho da própria máquina, **com o usuário do vMix logado**, no PowerShell como Administrador (se o
usuário do vMix não é administrador, o Windows pede a senha de um), rode:

```powershell
cd C:\ntv\playout-vmix\deploy
powershell -ExecutionPolicy Bypass -File .\setup.ps1 -Preset "D:\vMix\playout.vmix"
```

| Parâmetro | O que é |
| --- | --- |
| `-Preset` | O preset do vMix (`.vmix`) com que o playout abre o vMix. Obrigatório só na primeira vez, quando a configuração ainda não existe. |
| `-UsuarioVmix DOMINIO\usuario` | A conta do vMix. Padrão: quem está logado na área de trabalho desta máquina. Por RDP o Windows não diz quem é: aí ele é obrigatório. |
| `-ProgramaVmix` | O `.exe` do vMix. Padrão: `C:\Program Files (x86)\vMix\vMix64.exe`. |
| `-ArquivoNssm`, `-ArquivoFfmpeg` | O zip já baixado do NSSM 2.24 ou do ffmpeg 7.1.1 (máquina sem internet, site fora do ar). O SHA-256 é conferido do mesmo jeito. |
| `-Forcar` | Segue mesmo com uma grade em andamento (veja os cuidados abaixo). |

O setup tem 14 passos, e cada um diz o que fez:

1. confere o Node (20 ou mais novo), o npm, o git e o usuário do vMix, e se há uma grade no ar;
2. cria as pastas em `C:\ProgramData\NTV-Playout` e tranca as permissões dela e da pasta do código;
3. baixa o NSSM e o ffmpeg e confere o SHA-256 de cada um;
4. faz o build das telas e da API e copia as telas;
5. cria a configuração, `C:\ProgramData\NTV-Playout\playout.config.json`, se ela ainda não existe;
6. instala o serviço `NTV-Playout` pelo NSSM (início automático, reinício em 3 s se cair, logs com rotação); numa
   reinstalação, guarda antes e grava de novo depois o ambiente do serviço (a [central de avisos](#a-central-de-avisos-e-o-proxy));
7. copia o script das tarefas para `C:\ProgramData\NTV-Playout`;
8. cria as tarefas `PlayoutReabrirVmix` (o serviço a dispara) e `PlayoutAbrirVmix` (no logon do usuário do vMix);
9. deixa o vMix com um lançador só: move para `C:\ProgramData\NTV-Playout\atalhos-antigos` os atalhos que abrem o vMix
   nas pastas Inicializar e lista os outros lançadores (valores `Run` do registro, outras tarefas agendadas), para
   tirar à mão;
10. energia na tomada: sem suspender, sem hibernar, vídeo sempre ligado;
11. Windows Update: não reinicia sozinho com o usuário logado;
12. sem a janela "parou de funcionar" do Windows (um vMix que quebra fecha e é reaberto);
13. firewall: a regra `NTV-Playout 3200` (TCP 3200, perfis Domínio e Privado, só da sub-rede local);
14. os atalhos **Playout**, **Atualizar Playout** e **Reiniciar Playout** na área de trabalho pública e a conferência da
    instalação.

No fim, o setup diz se a central de avisos está no serviço (`central de avisos configurada (producao)`) ou não
(`ATENÇÃO  sem a central de avisos: rode deploy\avisos.bat`; numa instalação nova, é o esperado: veja
[A central de avisos](#a-central-de-avisos-e-o-proxy)). Acesse **http://localhost:3200** nesta máquina, ou
`http://<nome-da-máquina>:3200` de outro computador da rede.

Cada linha da conferência é `OK` ou `ATENÇÃO`, com o que fazer. Depois de acertar, rode só a conferência de novo (ela
não muda nada na máquina):

```powershell
powershell -ExecutionPolicy Bypass -File .\conferir.ps1
```

**Cuidados:**

- **Nunca redirecione a saída de erro** do setup ou do atualizar (`2>&1` ou `*>&1`). No Windows PowerShell 5.1, um
  aviso do npm ou do git, que sai na saída de erro, vira erro e para o script no meio.
- **Pode rodar de novo por cima** (para reinstalar, ou depois de atualizar o código): a configuração que já existe fica
  como está (o `-Preset` e o `-ProgramaVmix` não mudam nada nela: para trocar o preset, edite `vmix.reabrir.preset`),
  o serviço e as tarefas são trocados, a regra do firewall não se repete e os atalhos já movidos não se movem de novo.
- **Com uma grade em andamento** (no preparo, que começa 10 min antes do primeiro item, ou no ar), o setup para antes
  de mexer em qualquer coisa e diz até quando ela vai: rode depois dela. Com `-Forcar`, ele segue, e isso custa caro: o
  serviço fica parado por alguns minutos (do build da API até ser instalado de novo), nada comanda o vMix nesse
  meio-tempo (corte, GC, gravação, reabrir o vMix) e o ar pode piscar; quando o serviço volta, retoma pelo relógio. Se
  o serviço não responde, o setup segue com `ATENÇÃO`: serviço quebrado é quando mais se precisa do setup.
- **Se o setup parar no meio** (um erro, ou Ctrl+C) depois de parar o serviço, ele liga o serviço de volta e diz como
  ficou. Acerte o que a mensagem diz e rode de novo.

## O resto da configuração (à mão)

O setup cria a configuração com os caminhos desta máquina (o vMix e o preset, o ffmpeg, as pastas em `ProgramData`),
mas não sabe o resto. Escreva à mão:

- `vmix.inputs` (`redeMinas`, `contingencia` e `telaSeguranca`): os inputs fixos do preset desta máquina;
- `midia.pastas`: as pastas de vídeos que o **Escolher…** das telas navega;
- `vmix.pastaGravacoes`: onde o vMix grava (para a conferência olhar o espaço em disco).

A configuração não tem segredo: a central de avisos fica no ambiente do serviço (veja
[A central de avisos](#a-central-de-avisos-e-o-proxy)). Uma configuração antiga com os campos `telegram` e
`sinalDeVida` sobe do mesmo jeito (os dois são ignorados), mas eles guardam segredos velhos: **apague os dois** (veja
[o serviço](../api/SERVICO.md#configuração)).

Os campos são os do [ensaio](../api/ENSAIO.md#3-escrever-a-configuração) e os do [serviço](../api/SERVICO.md#configuração).
Só administradores mudam o arquivo (ele é legível só por SYSTEM, Administradores e o usuário do vMix). No PowerShell de
administrador:

```powershell
notepad C:\ProgramData\NTV-Playout\playout.config.json
```

Salve em UTF-8 (o Bloco de Notas do Windows 10 e 11 já salva assim). Depois, **fora de uma grade**, reinicie o serviço
(ele só lê a configuração quando sobe: o ícone **Reiniciar Playout**, veja [Reiniciar](#reiniciar), ou o comando abaixo)
e confira:

```powershell
Restart-Service NTV-Playout
powershell -ExecutionPolicy Bypass -File C:\ntv\playout-vmix\deploy\conferir.ps1
```

Os snapshots do detector de sinal ficam em `C:\ProgramData\NTV-Playout\snapshots`, onde o setup deixa o usuário do vMix
escrever (é o vMix dele que grava as fotos). Se você apontar `vmix.pastaSnapshots` para uma pasta **fora** de
`C:\ProgramData\NTV-Playout`, o setup não dá permissão nenhuma lá: o usuário do vMix precisa poder escrever nela.

## A central de avisos e o proxy

Os avisos que pedem atenção (live sem sinal, vMix fora, nada no ar...) e o sinal de vida do serviço vão para a
**central de avisos** da NTV (o NTV Avisos, `https://avisos.ntv.tv.br`), que avisa por WhatsApp e e-mail e percebe
quando o serviço para de mandar sinal (o monitor `servico` do projeto `playout`). Todo aviso continua no log e na tela
**Registro**. Sem a central, o serviço sobe do mesmo jeito, e os avisos ficam só no log e no registro.

A central fica no **ambiente do serviço**, não na configuração: o valor `AppEnvironmentExtra` de
`HKLM\SYSTEM\CurrentControlSet\Services\NTV-Playout\Parameters`, onde o setup já põe o `NODE_ENV=production`. Quem
grava é o `deploy\avisos.bat`:

| Variável | Quem lê | Valor |
| --- | --- | --- |
| `AVISOS_URL` | o playout | `https://avisos.ntv.tv.br` |
| `AVISOS_CHAVE` | o playout | a chave do projeto na central (**segredo**) |
| `AVISOS_AMBIENTE` | o playout | `producao` na máquina do ar; `teste` numa de teste |
| `HTTPS_PROXY` | o Node | o proxy da emissora (`http://host:porta`); só com proxy |
| `NO_PROXY` | o Node | `localhost,127.0.0.1`; só com proxy |
| `NODE_USE_ENV_PROXY` | o Node | `1`; só com proxy |
| `NODE_USE_SYSTEM_CA` | o Node | `1` |

**Para pôr (ou trocar) a central:** dois cliques em `deploy\avisos.bat` (ele pede confirmação de administrador: clique
"Sim"). Ele:

1. confere o serviço instalado e a grade: com uma em andamento, **pergunta** antes de seguir, como o **Reiniciar
   Playout** (o serviço reinicia no passo 4);
2. pergunta o endereço da central (Enter = `https://avisos.ntv.tv.br`), a **chave do projeto** (começa com `ntv_`; não
   aparece enquanto você digita ou cola), se esta é a máquina do ar (`producao`) ou uma de teste (`teste`), e o
   **proxy** (mostra o do Windows e o `HTTPS_PROXY` da máquina, se houver). Rodando de novo, Enter mantém o que o
   serviço já tem (a chave, o proxy...), e `nenhum` tira o proxy. Um proxy novo sem usuário leva mais uma pergunta, o
   usuário, se ele pede um; a senha também não aparece. Uma resposta fora do formato (um endereço com caminho, uma
   porta fora de 1 a 65535, um caractere que a URL não aceita no usuário ou na senha) é recusada e perguntada de novo,
   sem voltar à tela;
3. confere que o Node do serviço sobe com o ambiente novo (roda `node -e 0` com ele, sem mostrar a saída, que pode ter
   a senha do proxy) e só então grava as variáveis direto no registro, sem mexer nas outras linhas do ambiente do
   serviço. Se o Node não sobe (um proxy que ele não lê, ou um `HTTP_PROXY` das variáveis do sistema sem `http://`),
   **não grava nada** e diz isso: o serviço segue como estava;
4. para o serviço e liga de novo (ele só lê o ambiente quando sobe) e espera ele responder (até 60 s). Se ele não
   responde, **volta o ambiente de antes**, liga o serviço de novo e espera de novo: a configuração nova da central não
   fica, e o `avisos.bat` termina em amarelo dizendo isso. Ele nunca deixa o serviço do ar caindo;
5. espera (até 15 s) o primeiro pedido do serviço à central e mostra como terminou: `ok`, `chave recusada`,
   `monitor não cadastrado` ou `sem resposta desde 10h47`, com o que fazer.

**Equivalente manual** (PowerShell como administrador), com `-Desligar` para tirar a central e o proxy do serviço, e
`-Forcar` para reiniciar sem perguntar mesmo com uma grade em andamento:

```powershell
cd C:\ntv\playout-vmix\deploy
powershell -ExecutionPolicy Bypass -File .\avisos.ps1 [-Desligar] [-Forcar]
```

**A chave é segredo:** nunca no git, por e-mail, chat ou print. O `avisos.ps1` nunca a mostra, nunca a passa por linha
de comando (grava direto no registro) e não a escreve em arquivo. A chave de registro do serviço não é trancada: quem
entra na máquina pode lê-la, como lia a configuração quando ela guardava os segredos dos avisos.

**O proxy.** O Node só segue o proxy com `NODE_USE_ENV_PROXY=1` (Node 24 ou mais novo) e aceita os certificados do
Windows (para um proxy que abre o HTTPS com um certificado da emissora) com `NODE_USE_SYSTEM_CA=1` (24.6 ou mais novo):
com proxy e um Node mais velho, o `avisos.ps1` avisa. Cuidados:

- **Só o `HTTPS_PROXY`, nunca o `HTTP_PROXY`:** as chamadas ao vMix e ao NTV-GC são `http://` e não podem passar pelo
  proxy. Se a máquina tem `HTTP_PROXY` (ou `HTTPS_PROXY`) nas variáveis do sistema, o serviço a herda: o `avisos.ps1`
  e o `conferir.ps1` avisam.
- **Proxy com usuário e senha:** o jeito mais simples é responder só `http://host:porta` e dar o usuário e a senha nas
  perguntas seguintes, como são (`DOMINIO\usuario`, uma senha com `%`, `@` ou `:`): o script os põe na URL do proxy
  codificados. Escrito inteiro na resposta do proxy (`http://usuario:senha@host:porta`), o usuário e a senha só levam
  letras, números e `- . _ ~ ! $ & ' ( ) * + , ; =`; o resto vai codificado: `%` como `%25`, `\` como `%5C`, `@` como
  `%40`, `:` como `%3A`, `/` como `%2F`, `#` como `%23` (por exemplo `http://DOMINIO%5Cusuario:s3nh%40@proxy:3128`). Um
  `%` ou `\` solto, ou uma porta acima de 65535, faria o Node do serviço parar na partida, com o proxy (e a senha) no
  log: o script recusa. A senha é tratada como a chave.
- **Proxy que só aceita o login do Windows** (NTLM, Kerberos) o Node não atravessa: peça ao TI para liberar
  `avisos.ntv.tv.br` para esta máquina no proxy.
- O proxy que o Windows mostra (`netsh winhttp show proxy`) pode não ser o do navegador (Configurações > Rede e
  Internet > Proxy). Na dúvida, pergunte ao TI.

**Setup, atualizar e conferir.** O setup reinstala o serviço e guarda o ambiente dele antes, para gravá-lo de novo
depois (passo 6): a central fica. O atualizar não mexe no serviço. Os dois terminam com a linha da central
(`central de avisos configurada (producao, proxy host:porta)` ou `sem a central de avisos: rode deploy\avisos.bat`). O
`conferir.ps1` tem a parte "a central de avisos": as variáveis (sem mostrar a chave nem o usuário e a senha do proxy),
o proxy e as opções do Node, e como terminou o último pedido à central. A tela **No ar** mostra o mesmo no ponto
**Avisos**.

**Na máquina do ar, a primeira vez,** fora de uma grade e nesta ordem:

1. Se a configuração dela tem `sinalDeVida` com uma URL (um monitor externo), pause esse monitor: os pulsos vão parar.
2. **Atualizar Playout.** A versão nova sobe com a central desligada (os avisos ficam só no log). Este atualizar ainda
   roda o script que estava na máquina: a linha da central só aparece do próximo em diante. Depois dele, **recarregue
   (F5) as telas abertas** em qualquer navegador (a do ar inclusive): uma tela aberta antes continua com a versão
   anterior até ser recarregada.
3. `deploy\avisos.bat`: a chave do projeto `playout`, `producao` e o proxy da emissora. Ele deve terminar com
   `central de avisos: ok`.
4. Na central, confira o monitor `servico` em `ok` (`/v1/admin/monitores?projeto=playout`).
5. O ponto **Avisos** verde na tela **No ar** e o `conferir.ps1` sem `ATENÇÃO` na parte da central.
6. Apague da configuração os campos `telegram` e `sinalDeVida` (veja [O resto da configuração](#o-resto-da-configuração-à-mão))
   e, fora de uma grade, reinicie o serviço.

O primeiro relato de verdade sai no primeiro problema real; confira-o em `/v1/admin/eventos?projeto=playout`.

## Login automático

Depois de uma queda de energia, a máquina religa sozinha (BIOS), o Windows entra sozinho com o usuário do vMix e a
tarefa de logon abre o vMix com o preset. Sem o login automático, ninguém entra e o vMix não volta. O setup não o liga;
use o **Autologon da Sysinternals**:

1. Baixe o Autologon: https://learn.microsoft.com/sysinternals/downloads/autologon.
2. Rode o `Autologon64.exe` como administrador.
3. Preencha **Username**, **Domain** e **Password** do usuário do vMix e clique em **Enable**. (O Autologon guarda a
   senha cifrada, não em texto no registro.)
4. Reinicie a máquina e confira: o Windows entra sozinho e o vMix abre com o preset.

> **A senha que expira.** Uma conta do domínio costuma ter senha que expira (ou que o TI troca). Quando ela muda, o
> login automático para de funcionar, sem aviso: depois da próxima queda de energia, ninguém entra e o vMix não volta.
> **Peça ao TI uma senha que não expira para essa conta, ou use uma conta local só para o playout.** Se a senha mudar,
> rode o Autologon de novo com a nova.

Na BIOS, ligue a opção que religa a máquina quando a energia volta (algo como "Restore on AC Power Loss: Power On"). A
conferência lembra disso e confere o login automático.

## Dia a dia do operador

- O serviço sobe sozinho quando o Windows liga, e o vMix abre sozinho, com o preset, no logon do usuário do vMix.
- **Telas:** ícone **Playout** na área de trabalho (abre `http://localhost:3200`), ou `http://<nome-da-máquina>:3200` de
  outro computador da rede.
- **Se o vMix fechar ou travar no meio de uma grade**, o serviço o reabre com o preset, religa a saída SDI e retoma o ar
  pelo relógio. Enquanto isso, a tela **No ar** mostra uma faixa vermelha, e a central de avisos avisa (WhatsApp e
  e-mail). Fora de uma grade, ninguém vigia o vMix.
- **Para fechar o vMix de propósito no meio de uma grade**, aperte antes **Assumir manual**: no manual, o playout não o
  reabre (só avisa).
- **Não pare o serviço** (`services.msc`) no meio de uma grade: parado, nada comanda o vMix.
- **Reiniciar o serviço** (depois de mudar a configuração, ou se as telas pararem de responder): ícone **Reiniciar
  Playout** na área de trabalho (veja [Reiniciar](#reiniciar)).
- **Conferir a instalação**, a qualquer hora: `conferir.ps1` (veja [Instalar](#instalar)).

## Atualizar

**Jeito fácil — um clique:** ícone **Atualizar Playout** na área de trabalho. Ele pede confirmação de administrador:
clique "Sim" (se o usuário do vMix não é administrador, o Windows pede o usuário e a senha de um administrador). Ele:

1. confere se há uma grade em andamento: com uma, **não atualiza** e diz até quando ela vai (atualize depois dela);
2. puxa o código novo da branch `main` do GitHub (`git fetch origin` e `git checkout -f -B main origin/main`, como o
   NTV-GC): **descarta qualquer alteração local** no código, porque esta máquina é de operação, não de desenvolvimento;
3. faz o build das telas, com o serviço no ar, e o da API, com o serviço parado (um ou dois minutos), e troca as telas;
4. copia de novo o script das tarefas para `C:\ProgramData\NTV-Playout`;
5. liga o serviço, espera ele responder (até 60 s) e mostra a versão e o código (o commit) e se a central de avisos
   está no serviço (o atualizar não mexe nela).

Ao terminar, aperte **Ctrl+F5** nas telas abertas (nesta máquina e nos outros computadores) para carregar a versão
nova.

> O atalho roda `deploy\atualizar.bat`. Sem o atalho na área de trabalho, dois cliques nesse arquivo fazem o mesmo (e o
> `setup.ps1` põe o atalho de volta).

**Equivalente manual** (PowerShell como administrador), o único jeito de usar o `-Forcar`:

```powershell
cd C:\ntv\playout-vmix\deploy
powershell -ExecutionPolicy Bypass -File .\atualizar.ps1
```

- `-Forcar` atualiza mesmo com uma grade em andamento: o serviço fica parado durante o build da API (um ou dois
  minutos), nada comanda o vMix nesse meio-tempo e o ar pode piscar; quando ele volta, retoma pelo relógio. Use só se a
  versão nova precisa entrar já.
- Se o serviço não responde (caiu, ou não sobe), o atualizar segue, com `ATENÇÃO`: é quando mais se precisa atualizar.
- Se o atualizar parar no meio (um erro, sem internet, Ctrl+C) depois de parar o serviço, ele liga o serviço de volta.
- Como no setup: nunca com `2>&1` ou `*>&1`.
- O atualizar não troca o serviço, as tarefas nem o ffmpeg, e roda a versão dele que já estava na máquina (a nova vale
  da próxima vez). Quando a versão nova mexer na instalação (o `setup.ps1`), rode o setup de novo por cima, sem
  `-Preset` (a configuração fica).

## Reiniciar

**Um clique:** ícone **Reiniciar Playout** na área de trabalho. Ele pede confirmação de administrador: clique "Sim".
Ele:

1. confere a grade: com uma em andamento (preparo ou no ar), **pergunta** antes de reiniciar e diz até quando ela vai.
   Digite `S` e Enter para reiniciar; qualquer outra resposta cancela, e nada muda;
2. para o serviço e liga de novo (alguns segundos);
3. espera ele responder (até 60 s) e mostra a versão.

Reiniciado no meio de uma grade, o serviço a retoma de onde parou (pelo relógio, com o manual e os avisos que já tinham
saído). Enquanto ele volta, nada comanda o vMix, e os relatos à central que esperam reenvio se perdem. Não muda o
código nem a instalação: para a versão nova, use o **Atualizar Playout**.

- Se o serviço não responde (travou), o reiniciar segue, com `ATENÇÃO`: é quando mais se precisa reiniciar.
- Se o reiniciar parar no meio (um erro, Ctrl+C) com o serviço parado, ele liga o serviço de volta.

> O atalho roda `deploy\reiniciar.bat`. Sem o atalho na área de trabalho, dois cliques nesse arquivo fazem o mesmo.

**Equivalente manual** (PowerShell como administrador); com `-Forcar`, reinicia sem perguntar, mesmo com uma grade em
andamento:

```powershell
cd C:\ntv\playout-vmix\deploy
powershell -ExecutionPolicy Bypass -File .\reiniciar.ps1
```

## Onde estão as coisas

| O quê | Onde |
| --- | --- |
| Código | Onde você clonou, por exemplo `C:\ntv\playout-vmix`; os scripts da instalação ficam em `deploy\` |
| Configuração | `C:\ProgramData\NTV-Playout\playout.config.json` |
| Banco de dados | `C:\ProgramData\NTV-Playout\dados\playout.sqlite` |
| Telas | `C:\ProgramData\NTV-Playout\web` (cópia de `web\dist`) |
| Snapshots do detector de sinal | `C:\ProgramData\NTV-Playout\snapshots` |
| Logs do serviço | `C:\ProgramData\NTV-Playout\logs\playout.out.log` e `playout.err.log` (do NSSM, um arquivo novo a cada 10 MB) |
| Log das tarefas (abrir e reabrir o vMix) | `C:\ProgramData\NTV-Playout\logs\tarefa\reabrir-vmix.log` |
| ffmpeg e ffprobe | `C:\ProgramData\NTV-Playout\ffmpeg\bin` |
| NSSM | `deploy\bin\nssm.exe` (baixado pelo setup, fora do Git) |
| O script que as tarefas rodam | `C:\ProgramData\NTV-Playout\reabrir-vmix.ps1` (e o `comum.ps1` ao lado) |
| Atalhos do vMix que o setup tirou das pastas Inicializar | `C:\ProgramData\NTV-Playout\atalhos-antigos` (o `origem.txt` diz de onde veio cada um) |
| Serviço Windows | `NTV-Playout` (em `services.msc`) |
| A central de avisos e o proxy | o ambiente do serviço: `AppEnvironmentExtra` em `HKLM\SYSTEM\CurrentControlSet\Services\NTV-Playout\Parameters` (quem grava é o `deploy\avisos.bat`) |
| Tarefas agendadas | `PlayoutAbrirVmix` e `PlayoutReabrirVmix` (no Agendador de Tarefas) |
| Firewall | a regra de entrada `NTV-Playout 3200` |

Em `C:\ProgramData\NTV-Playout`, só SYSTEM e Administradores escrevem. O usuário do vMix lê a configuração (a tarefa lê
dela o programa e o preset) e escreve só em `logs\tarefa` e em `snapshots`. Em `snapshots` fica o arquivo `.nao-apagar`,
que só os administradores apagam: com ele, a pasta nunca fica vazia, e uma pasta vazia o usuário do vMix poderia trocar
por um link que desviaria o que o serviço (SYSTEM) apaga ali. Não o apague (o setup o cria de novo).

## Backup do banco (recomendado)

O arquivo `C:\ProgramData\NTV-Playout\dados\playout.sqlite` é o banco inteiro (os modelos, as grades e o registro do que
foi ao ar). Copie-o de tempos em tempos para um lugar seguro (pendrive, rede). Para a cópia sair inteira, pare o serviço
antes, **fora de uma grade**:

```powershell
Stop-Service NTV-Playout
Copy-Item C:\ProgramData\NTV-Playout\dados\playout.sqlite D:\backup\playout-2026-12-11.sqlite
Start-Service NTV-Playout
```

Para voltar um backup, do mesmo jeito: pare o serviço, copie o arquivo para o lugar do `playout.sqlite` e ligue o
serviço.

## Desinstalar

```powershell
cd C:\ntv\playout-vmix\deploy
powershell -ExecutionPolicy Bypass -File .\desinstalar.ps1
```

- **Tira** o serviço `NTV-Playout` (ele para na hora, mesmo no meio de uma grade; o vMix fica como está), as tarefas
  `PlayoutReabrirVmix` e `PlayoutAbrirVmix`, os atalhos **Playout**, **Atualizar Playout** e **Reiniciar Playout** da
  área de trabalho e a regra do firewall `NTV-Playout 3200`, e devolve às pastas Inicializar os atalhos do vMix que o setup tinha movido (o vMix
  volta a abrir no logon como antes da instalação).
- **Mantém** `C:\ProgramData\NTV-Playout` (a configuração, o banco, os logs: nada ali é apagado), o código, os ajustes de
  energia, do Windows Update e da janela de erro, e as permissões trancadas da pasta do código e da pasta de dados. No
  fim, ele escreve os comandos para desfazer cada um.
- O login automático foi ligado à mão: para desligá-lo, abra o `Autologon64.exe` e clique em **Disable**.

Para apagar também os dados e o código, depois de desinstalar (e de guardar uma cópia do banco), numa **janela de
comando** (`cmd`) como administrador:

```
rmdir /s /q C:\ProgramData\NTV-Playout
rmdir /s /q C:\ntv\playout-vmix
```

Use o `rmdir` da janela de comando, **nunca o `Remove-Item -Recurse` do PowerShell**: o usuário do vMix escreve em
`logs\tarefa` e em `snapshots` e pode ter deixado ali um link (junção), que o `Remove-Item` do Windows PowerShell 5.1
seguiria, apagando também o que o link aponta. O `rmdir /s` não entra em links. O desinstalar avisa se achou um; se
avisou, apague antes cada link com `rmdir "<link>"` (sem o `/s`: apaga só o link).

## Solução de problemas

- **"Falta o programa 'node'" (ou `npm.cmd`, ou `git`):** instale-o (marque "Add to PATH") e abra outro PowerShell.
- **"Há uma grade em andamento até HH:MM":** o setup e o atualizar não param o serviço no meio de uma grade. Rode depois
  dela, ou com `-Forcar` (o ar pode piscar).
- **"não achei quem está logado na área de trabalho desta máquina":** por RDP, rode o setup com
  `-UsuarioVmix DOMINIO\usuario`.
- **"o Windows ainda não apagou o serviço NTV-Playout (ficou marcado para remoção)":** feche a janela Serviços
  (`services.msc`) e o Gerenciador de Tarefas e rode o setup de novo.
- **"O SHA-256 de ... não bate":** o download veio corrompido, ou o site trocou o arquivo. Baixe o zip de outro jeito
  (outro computador, outra rede) e passe-o com `-ArquivoNssm` ou `-ArquivoFfmpeg`.
- **`npm warn EBADENGINE` do Vitest no build das telas:** com o Node mais velho que o 22.12, é só aviso (os testes da web
  não rodam nesta máquina).
- **"detected dubious ownership" no atualizar** (logo no primeiro comando do git, o `git rev-parse`, antes do
  `git fetch`): a dona da pasta do código não é a sua conta nem o grupo Administradores (ela foi clonada por outra
  conta, ou de um PowerShell comum). Num PowerShell de administrador, passe a pasta para o grupo Administradores e
  atualize de novo: `icacls "C:\ntv\playout-vmix" /setowner *S-1-5-32-544 /T`.
- **"Unable to create '...\.git\index.lock': File exists" no atualizar:** um atualizar anterior parou no meio do
  `git checkout` (Ctrl+C, a janela fechada, a máquina desligada) e deixou a trava do git. Confira no Gerenciador de
  Tarefas que nenhum `git.exe` está rodando, apague a trava num PowerShell de administrador e atualize de novo (o
  `git checkout -f` refaz a pasta inteira): `Remove-Item C:\ntv\playout-vmix\.git\index.lock`.
- **As telas não abrem:** em `services.msc`, `NTV-Playout` deve estar "Em execução"; veja
  `C:\ProgramData\NTV-Playout\logs\playout.err.log` (uma configuração com um campo errado aparece ali como `Erro: ...`) e
  rode `conferir.ps1`.
- **Uma pasta de vídeos da rede "não existe" para o playout** (o **Escolher…** não a abre, a grade diz que o arquivo
  não existe, mas no Explorador do usuário do vMix ela abre): o serviço roda como SYSTEM, que não vê as unidades
  mapeadas do usuário (`Z:\`) nem os compartilhamentos que ele abriu com a senha dele. Em `midia.pastas` e nos itens da
  grade, use o caminho UNC (`\\servidor\videos`), e o compartilhamento tem de dar leitura à conta desta máquina
  (`DOMINIO\NOME-DA-MAQUINA$`, é por ela que o SYSTEM entra na rede): peça ao TI.
- **As telas abrem nesta máquina, mas não de outro computador:** use `http://<nome-da-máquina>:3200` e rode
  `conferir.ps1` (ele diz se a regra do firewall existe e está ligada). Se o passo 13 do setup disse que a política do
  domínio ignora as regras locais do firewall, a regra existe e não vale: peça ao TI para liberar a porta TCP 3200 vinda
  da sub-rede local.
- **O vMix não abriu no logon:** veja `C:\ProgramData\NTV-Playout\logs\tarefa\reabrir-vmix.log` e, no Agendador de
  Tarefas, o "Resultado da última execução" da `PlayoutAbrirVmix`. Rode `conferir.ps1`: ele aponta outro lançador do
  vMix e o login automático desligado.
- **Uma janela do PowerShell aparece por cima do vMix no logon:** no Windows 11, com o Terminal do Windows como
  terminal padrão, o `-WindowStyle Hidden` da tarefa pode não esconder a janela. Na conta do vMix, abra o Terminal,
  Configurações > Inicialização > "Aplicativo de terminal padrão" e escolha "Host da Janela de Console do Windows".
- **A central de avisos não responde** (o `avisos.bat`, o `conferir.ps1` ou o ponto **Avisos** da tela No ar):
  - `chave recusada`: a chave está errada ou foi trocada na central. Rode o `avisos.bat` com a chave certa.
  - `monitor não cadastrado`: o projeto da chave não tem o monitor `servico`. Cadastre-o na central (ou confira se a
    chave é a do projeto `playout`).
  - `sem resposta desde 10h47`: sem internet, proxy errado ou a central fora. Confira o proxy no `avisos.bat`; um proxy
    que pede o login do Windows (NTLM) o Node não atravessa (peça ao TI para liberar `avisos.ntv.tv.br`); um proxy que
    abre o HTTPS pede o Node 24.6 ou mais novo. O motivo de cada pedido que falhou fica nos logs do serviço. Os
    relatos esperam (até 100) e saem quando a central voltar.
  - `desligada` com o `avisos.bat` já rodado: o serviço ainda não foi reiniciado (Reiniciar Playout, fora de uma grade).
- **O atalho Atualizar Playout (ou Reiniciar Playout) pisca e some:** a confirmação de administrador foi recusada (ou
  fechada). Clique de novo e responda "Sim" (ou, com o usuário do vMix sem ser administrador, o usuário e a senha de um
  administrador).

## Roteiro da máquina de teste

Na **máquina de teste** (nunca numa que está no ar), siga na ordem e anote o que viu e o que não aconteceu como
descrito. Os passos 4 a 6 precisam de uma grade em andamento: arme a de hoje com o primeiro item daqui a uns 15
minutos, como no [Roteiro das telas](../api/ENSAIO.md#roteiro-das-telas), com a saída SDI (External) ligada no vMix.

1. **Instalar do zero.** Antes, ponha um atalho do vMix na pasta Inicializar do usuário do vMix (para ver o setup
   movê-lo) e, se der, use um preset com espaço e acento no caminho (`D:\Presets\Programação.vmix`). Clone e rode o
   setup como em [Instalar](#instalar). *Deve acontecer:* os 14 passos sem erro, a conferência sem `ATENÇÃO`, fora
   da central de avisos, do login automático e dos dois lembretes, e o fim "Instalado, com atenção (veja acima)" em
   amarelo, com a única `ATENÇÃO` do próprio setup "sem a central de avisos: rode deploy\avisos.bat" (outra: anote
   qual). Olhe também:
   - a linha da suspensão na conferência diz "suspensão e hibernação desligadas na tomada", e não "não deu para ler";
     confira também com a hibernação desligada no Windows (`powercfg /hibernate off` e rode o `conferir.ps1` de novo);
   - `.\bin\nssm.exe get NTV-Playout AppParameters` mostra
     `"C:\ntv\playout-vmix\api\dist\main.js" --config "C:\ProgramData\NTV-Playout\playout.config.json"`, com as aspas;
   - `(Get-ScheduledTask PlayoutAbrirVmix).Settings.Priority` e `(Get-ScheduledTask PlayoutReabrirVmix).Settings.Priority`
     dão `4`;
   - `icacls C:\ProgramData\NTV-Playout\playout.config.json` mostra só SYSTEM e Administradores com `(F)` e o usuário do
     vMix com `(R)`;
   - logado como o usuário do vMix (sem ser administrador), tentar apagar
     `C:\ProgramData\NTV-Playout\snapshots\.nao-apagar` (no Explorador, ou `del` num `cmd` comum) dá acesso negado, e
     renomeá-lo também; `icacls C:\ProgramData\NTV-Playout\snapshots\.nao-apagar` mostra só SYSTEM e Administradores
     com `(F)` e Usuários com `(R)`;
   - o passo 9 diz que moveu o atalho do vMix para `atalhos-antigos`. Se o domínio redireciona as pastas do usuário (a
     pasta Inicializar dele fica noutro lugar, por exemplo na rede), confira na sessão do usuário do vMix onde ela fica
     (`shell:startup` no Executar, Win+R): o setup só olha `C:\Users\<usuário>\AppData\Roaming\Microsoft\Windows\Start
     Menu\Programs\Startup`; se a dele é outra, anote se o atalho ficou lá.
2. **Rodar o setup de novo por cima.** Antes, anote `Get-FileHash C:\ProgramData\NTV-Playout\playout.config.json`. Rode
   o setup de novo, sem `-Preset`. *Deve acontecer:* "já existe: não mexo nela", e o mesmo hash depois; o serviço e as
   tarefas trocados sem erro; "a regra 'NTV-Playout 3200' já existe: não crio outra" (e
   `@(Get-NetFirewallRule -DisplayName 'NTV-Playout 3200').Count` dá `1`); nenhum atalho movido de novo, e o
   `atalhos-antigos\origem.txt` igual. Com a central de avisos no serviço (o `avisos.bat` já rodou), o passo 6 diz
   "ambiente do serviço: NODE_ENV=production e as N linha(s) da instalação anterior (...)", e o fim, "central de avisos
   configurada". Depois, **Ctrl+C no meio**: rode o setup mais uma vez e aperte Ctrl+C logo
   depois de "parando o serviço NTV-Playout". *Deve aparecer:* em amarelo, "O serviço NTV-Playout, que o setup tinha
   parado, foi ligado de novo", e em `services.msc` ele "Em execução" (se o Ctrl+C pegou o `npm ci` da API no meio, o
   serviço pode não ficar de pé: rode o setup até o fim).
3. **Abrir as telas de outro computador da rede.** De outro computador do domínio, abra `http://<nome-da-máquina>:3200`.
   *Deve aparecer:* a tela **No ar**. Na máquina do vMix, `Get-NetConnectionProfile` mostra a rede como
   `DomainAuthenticated`, e `Get-NetFirewallRule -PolicyStore ActiveStore -DisplayName 'NTV-Playout 3200'` mostra a
   regra com `Enabled: True` e o perfil `Domain` (a regra vale de fato no perfil Domínio; se não aparece, a política do
   domínio a ignora).
4. **Fechar o vMix à mão no meio de uma grade.** Com a grade de hoje em andamento e a automação ligada (sem **Assumir
   manual**), feche o vMix (no X, ou Finalizar tarefa no Gerenciador de Tarefas). *Deve acontecer:* em segundos, a faixa
   vermelha "Reabrindo o vMix (tentativa 1)" na tela **No ar** e o aviso "vMix fechou → reabrindo o vMix"; o vMix abre
   com o preset, a saída SDI volta, o ar é retomado pelo relógio, a faixa some e chega o aviso "vMix reaberto em ... s,
   saída SDI religada → no ar: ...". O `logs\tarefa\reabrir-vmix.log` tem as linhas `[Reabrir]`. Olhe também:
   - **o `taskkill` com a placa SDI em uso:** com o vMix aberto há mais de 2 min e a saída SDI ligada, rode
     `schtasks /run /tn PlayoutReabrirVmix` (fecha e abre o vMix, com ou sem grade). No log da tarefa, o vMix tem de
     fechar em até 10 s depois da linha do `taskkill`; se o log diz que ele não fechou, anote;
   - **a prioridade do vMix:** no Gerenciador de Tarefas, Detalhes, botão direito no `vMix64.exe` > Definir prioridade:
     "Normal";
   - **as tentativas, a cada 2 min:** desligue a API do vMix (Settings > Web Controller, desmarque "Enable Web
     Controller") e feche o vMix no meio da grade. Cronometre as tentativas pelo log da tarefa (as linhas `[Reabrir]`
     "começo"). *Deve acontecer:* 2 min de uma para outra (a segunda logo depois de a primeira esperar a API 2 min);
     da segunda em diante, a tarefa fecha o vMix da anterior ("fechando o vMix"), nunca "ainda está abrindo; não fecho
     nem abro outro". Depois, ligue a API de novo no vMix aberto e veja-o voltar;
   - **no manual:** com **Assumir manual**, feche o vMix. Ele não volta, e chega o aviso "vMix sem resposta desde ...;
     em manual, o playout não reabre o vMix". Abra-o à mão e **Retomar**.
5. **Reiniciar a máquina no meio de uma grade.** Com a grade em andamento, reinicie o Windows (Iniciar > Reiniciar).
   *Deve acontecer:* o Windows entra sozinho com o usuário do vMix (login automático), a tarefa de logon abre o vMix com
   o preset (linhas `[Abrir]` no log da tarefa), o serviço religa a saída SDI e retoma o ar pelo relógio, e chega o aviso
   "vMix aberto, ...". Olhe também: **nenhuma janela do PowerShell pisca ou fica por cima do vMix** no logon (com o
   Terminal do Windows como terminal padrão, o `-WindowStyle Hidden` pode não esconder: anote), e o vMix com prioridade
   "Normal" no Gerenciador de Tarefas.
   - **reiniciar fora de uma grade:** sem grade em andamento, reinicie a máquina e deixe o login automático e a tarefa
     de logon abrirem o vMix; confira no vMix se a saída externa (External) abriu desligada. Arme uma grade que comece
     daqui a uns 15 min. *Deve acontecer:* no preparo (10 min antes do primeiro item), a saída externa liga sozinha e
     chega o aviso "a saída externa (SDI) do vMix estava desligada; liguei"; o ar segue normal, sem faixa vermelha. Se
     o vMix abriu com ela ligada, nenhum aviso: anote;
   - **boot frio, ninguém entra por mais de 5 min:** desligue o login automático (no `Autologon64.exe`, **Disable**),
     reinicie a máquina com a grade em andamento e não entre por uns 6 min. *Deve acontecer:* a faixa "Esperando o
     usuário do vMix entrar", nenhuma linha `[Reabrir]` no log da tarefa (nenhuma tarefa disparada) e, aos 5 min, o
     aviso "o usuário do vMix não entrou há 5 min: o login automático pode ter falhado ...". Entre: a tarefa de logon
     abre o vMix e o ar é retomado. Ligue o login automático de novo (**Enable**);
   - **a tarefa com ninguém logado:** ainda no boot frio, antes de entrar, rode a tarefa de outro computador da rede com
     uma conta de administrador desta máquina (`schtasks /run /s <nome-da-máquina> /tn PlayoutReabrirVmix`) e anote o
     código de saída (`echo %errorlevel%` no `cmd`) e o "Resultado da última execução" dela no Agendador de Tarefas. O
     serviço não dispara a tarefa sem ninguém logado, mas o que o `schtasks` faz nesse caso ainda não foi visto.
6. **Atualizar fora e durante uma grade.** Fora de uma grade, clique em **Atualizar Playout**. *Deve acontecer:* os 5
   passos sem erro (o git funciona com a pasta do código trancada, sem "dubious ownership"), o serviço de volta,
   a versão e o código no fim, e o lembrete do Ctrl+F5. Durante uma grade, clique de novo. *Deve acontecer:* "A
   atualização parou: Há uma grade em andamento até HH:MM", e nada muda (o serviço segue no ar). Depois, com
   `-Forcar` (o [equivalente manual](#atualizar)): "há uma grade em andamento ...; com -Forcar, sigo", o serviço para
   no build da API (a tela **No ar** mostra a faixa "O serviço do playout não responde"), volta e retoma pelo relógio;
   anote quanto tempo o ar ficou sem comando e se algo piscou. Com Ctrl+C depois de "parando o serviço", a linha amarela
   "O serviço NTV-Playout, que o atualizar tinha parado, foi ligado de novo".
7. **Reiniciar fora e durante uma grade.** Fora de uma grade, clique em **Reiniciar Playout**. *Deve acontecer:* os 3
   passos sem erro, "nenhuma grade em andamento", o serviço de volta em segundos e "Reiniciado.". Durante uma grade,
   clique de novo. *Deve acontecer:* a pergunta "Há uma grade em andamento até HH:MM"; responda `N`: "Cancelado: o
   serviço não foi reiniciado." e nada muda. Clique de novo e responda `S`: o serviço para e volta, a tela **No ar**
   mostra por alguns segundos a faixa "O serviço do playout não responde" e a grade segue de onde estava; anote quanto
   tempo o ar ficou sem comando e se algo piscou.
8. **Desinstalar e conferir o que ficou.** Rode o `desinstalar.ps1`. *Deve acontecer:* o serviço sumiu de
   `services.msc`, as duas tarefas sumiram do Agendador, os três atalhos sumiram da área de trabalho, a regra do firewall
   sumiu, o atalho do vMix do passo 1 voltou à pasta Inicializar, e `C:\ProgramData\NTV-Playout` ficou inteira
   (configuração, banco, logs), com os comandos para desfazer o resto escritos no fim. Para seguir usando a máquina de
   teste, instale de novo (sem `-Preset`: a configuração ficou); o setup move de novo o atalho devolvido.

### Limpeza da máquina de teste

O serviço do spike (`PlayoutTesteS3Tarefa`) ainda está instalado na máquina de teste. No PowerShell de administrador,
na pasta `deploy` (se ele estiver rodando, pare-o antes com `.\bin\nssm.exe stop PlayoutTesteS3Tarefa`):

```powershell
.\bin\nssm.exe remove PlayoutTesteS3Tarefa confirm
```

A tarefa `PlayoutReabrirVmix` do spike não precisa sair: o setup a troca pela dele (passo 8).

<p align="center"><img src="assets/averon-smp.png" alt="AVERON SMP" width="260"></p>
<h1 align="center">Averon Launcher</h1>
<p align="center">Launcher Electron do AVERON SMP para Windows, Linux e macOS.<br>Instalação automática, visual pixelado e modpack pelo AveronSync.</p>
<p align="center"><img alt="Electron" src="https://img.shields.io/badge/Electron-44.5.1-f6c844"> <img alt="Minecraft" src="https://img.shields.io/badge/Minecraft-1.21.1-c9362a"> <img alt="Launcher" src="https://img.shields.io/badge/Launcher-2.9.10-f6c844"></p>

![Interface do Averon Launcher](docs/launcher.png)

<p align="center"><img src="docs/startup-update.png" alt="Exemplo da tela de atualização automática" width="380"></p>

O fundo usa a paisagem Minecraft fornecida pelo responsável do Averon, com escurecimento para leitura, névoa e partículas douradas discretas. A identidade AVERON combina a logo voxel com dourado, vermelho, pedra e verde; mantém Monocraft em negrito e flutuação suave da logo. O painel consulta o servidor diretamente: números na captura são ilustrativos e variam na execução.

O Minecraft já abre com o menu AVERON personalizado desde a primeira execução. Ele é feito pelo próprio AveronOrigins; o launcher prepara as texturas e as teclas antes de abrir o jogo, com cache e verificação de integridade. Veja [menu e instalação inicial](docs/MENU.md).

## Baixar e jogar

A versão 2.9.10 inclui AveronSync 0.32 com chegada do cavalo ao apito, vínculo com bônus em estradas, dano de queda e ajuste de câmera para Better Third Person. No Windows, use o instalador `.exe`; no Linux, prefira o AppImage; no macOS, use o `.dmg` universal. Os arquivos ficam na página de [Releases](https://github.com/KaueBerto/hollow-launcher/releases/latest). Veja também o [guia do macOS](docs/MACOS.md).

1. Escolha **Nickname** ou **Microsoft** e ajuste a memória.
2. Clique em **Instalar e jogar** e aguarde a preparação inicial.
3. Abra **Multijogador** e entre no **AVERON SMP**.
4. Confirme o download do modpack pelo AveronSync. Se ele pedir reinício, feche o Minecraft, abra pelo launcher e conecte novamente.

A primeira preparação baixa Java 21, Minecraft 1.21.1, NeoForge 21.1.253 e recursos do jogo. Pode levar vários minutos. Nas próximas aberturas, o launcher reutiliza a instalação. O modpack é recebido **dentro do Minecraft**, ao entrar no servidor; a barra do launcher mostra a preparação da base.

O repositório e os downloads são públicos. Ao abrir, uma tela compacta com a logo verifica as atualizações, baixa e instala versões novas automaticamente, e reabre o Averon. Sem atualização, abre o launcher normalmente. Falha de conexão libera o jogo; Minecraft aberto impede a aplicação. A pasta do jogo é preservada. Versões 2.2.0 e 2.2.1 precisam aplicar esta atualização pelo botão antigo uma vez; versões portáteis precisam do instalador. Veja [como publicar atualizações](docs/LAUNCHER-UPDATES.md).

O download opcional instala a paisagem do **Distant Horizons** em `Distant_Horizons_server_data/<servidor>`. São 1,86 GB de download e 1,93 GB instalados. O download é retomável, verificado por hash e a opção começa desmarcada.

## Versão Electron

A versão 2.0 substitui a interface Windows Forms por HTML, CSS e JavaScript, com motor de instalação em Node.js. Não usa um executável C# como backend.

- Cores roxas da logo, fonte Monocraft em negrito e controles superiores sem borda.
- Flutuação suave da logo com animação CSS por `transform`, pausada ao ocultar a janela. Respeita a preferência do sistema por movimento reduzido.
- Entrada suave da interface, brilho discreto e pressão nos botões, troca animada de conta, progresso e avisos com transições. Animações não deslocam o layout final nem bloqueiam os controles.
- Paisagem Minecraft, névoa e 18 partículas quadradas, com movimento reduzido e pausa ao ocultar.
- Brilho dourado da logo ao clicar em Jogar e durante a preparação.
- Status Java direto, jogadores e ping por pong, atualização a cada 45 segundos enquanto visível e botão para atualizar. Falha de consulta mostra **Sem resposta**, permite jogar e não inventa estado offline.
- Memória por arraste ou teclado, permitindo selecionar até toda a RAM física detectada no PC.
- Reset com confirmação e preparação automática da nova instalação.
- Launcher escondido enquanto o Minecraft está aberto, retornando ao fechar o jogo.
- Atividade fixa **Jogando AveronSMP**, com a logo atual, no Discord enquanto o launcher estiver aberto, inclusive escondido. Reconecta se o Discord abrir depois e limpa ao sair: [configuração](docs/DISCORD.md).
- Perfil padrão seguro do responsável pelo servidor já na primeira abertura: teclas, sensibilidade, vídeo, áudio e configurações dos mods são instalados somente quando o jogador ainda não possui o arquivo. Preferências existentes nunca são substituídas: [detalhes](docs/PERFIL-PADRAO.md).
- EMF e ETF usam o preset visual oficial do AVERON em instalações novas e existentes. Uma configuração anterior diferente é guardada em backup antes da migração.
- Downloads HTTPS, hashes, tentativas automáticas e até 12 recursos em paralelo.
- Janela isolada: Node desabilitado na interface, sandbox e API limitada no preload.

No Windows, a pasta `%LOCALAPPDATA%\HollowSMP` e as preferências da versão 1.x são reaproveitadas. No Linux, os dados ficam em `${XDG_DATA_HOME:-~/.local/share}/averon-launcher`; no macOS, em `~/Library/Application Support/averon-launcher`. **Feche o launcher antigo antes de usar o novo.** O Electron inclui Chromium: o executável e o consumo de memória são maiores que na versão C#.

A política do modpack mantém configurações Java Properties locais para evitar que datas regravadas pelos mods invalidem a instalação do AutoModpack. A prevenção é aplicada na publicação do pacote e vale para o launcher atual. Consulte [a regra e a verificação de atualizações](docs/ATUALIZACOES.md).

## Contas

| Modo | Funcionamento |
| --- | --- |
| Nickname | Inicia diretamente com um nome de 3 a 16 letras, números ou `_`. Não autentica uma conta Microsoft; a entrada depende de o servidor permitir esse modo. |
| Microsoft | Autoriza a conta no navegador e inicia o Minecraft diretamente pelo Averon. Exige acesso ativo ao Minecraft Java e cadastro do aplicativo aprovado. |

O launcher oficial não é necessário. O Averon usa OAuth com PKCE no navegador do sistema, valida o acesso ao Minecraft Java e utiliza seu nome e UUID oficiais. O refresh token é protegido pelo cofre seguro disponível no sistema via Electron `safeStorage`; senha e access tokens não são salvos na conta. **Sair da conta** remove a sessão salva. O botão **Cancelar login** encerra a autorização em andamento.

**Integração em prévia:** o Client ID do Averon ainda não foi fornecido/aprovado. Sem esse cadastro, Microsoft exibe uma mensagem de configuração pendente antes de baixar o jogo. Nickname continua funcionando. O login com uma conta real só poderá ser validado após a aprovação. Consulte [o cadastro Microsoft](docs/MICROSOFT.md).

A autenticação do servidor é responsabilidade da configuração da VPS. Este projeto não altera essas regras.

## Resetar

O botão **Resetar** pede confirmação e reinstala a base do jogo. Preserva o nickname atual, modo de conta, memória e opção de lembrar nickname, além de teclas, distância de renderização, sensibilidade, áudio, vídeo, servidores favoritos e configurações dos mods. Mantém também a paisagem do Distant Horizons, seu registro e backups, além da pasta `schematics`. Os arquivos de preferências ficam no lugar durante a limpeza, inclusive se houver falha.

Mods, Java, bibliotecas, recursos, mundos locais, screenshots, logs e sessão Microsoft são removidos. **A exclusão desses arquivos não pode ser desfeita.** Faça backup dos mundos e screenshots que deseja guardar.

Depois, a base do jogo é preparada novamente. Entre no servidor para receber o modpack. O reset preserva o servidor e os perfis e bibliotecas compartilhados do launcher oficial.

Feche o Minecraft e aguarde atualizações do modpack antes. O reset recusa processos da instalação ainda ativos, arquivos ocupados e links de arquivos ou pastas. Os controles ficam desabilitados durante instalação e reset.

## Requisitos

- Windows 10/11 x86_64, uma distribuição Linux x86_64 moderna ou macOS 12 ou superior em Intel/Apple Silicon.
- Internet, espaço para o jogo/modpack e memória suficiente para o pack.
- Conta com Minecraft Java para Microsoft, e aplicativo Averon registrado/aprovado.

O jogador não precisa instalar Node.js, Electron, Java ou um SDK. A barra de RAM lê a capacidade física pelo sistema operacional, mostra a memória detectada e permite selecionar até o total: um PC de 8 GB permite 8 GB; um de 16 GB, 16 GB. O valor automático continua conservador em 6 GB ou menos. Usar toda a RAM pode deixar o Windows e processos nativos sem memória, então o jogador deve reduzir a seleção se houver travamentos. Preferências antigas acima da capacidade física são ajustadas ao carregar. A validação também ocorre antes de salvar e abrir o Java, mesmo se a interface for adulterada. Em PCs com menos de 4 GB, a abertura fica bloqueada.

## Desenvolver e compilar

Use Node.js 24 LTS e npm em Windows, Linux x64 ou macOS. As versões de dependências são fixadas no `package-lock.json`.

O JAR do AveronSync contém artes Cubees licenciadas separadamente e fica fora do Git público. Antes dos testes ou da compilação, coloque `averonsync-mc1.21.1-neoforge-4.0.6-averonsync.0.15.jar` em `assets/`: use a cópia em `resources/assets` do instalador correspondente, ou compile os fontes de `vendor/averonsync/AveronSync-0.15-source.zip` com os pacotes originais do responsável, seguindo `PETS-AVERONSYNC.md`. Confira o SHA-256 em [AVERONSYNC.md](docs/AVERONSYNC.md).

```powershell
npm ci
npm start
npm test
npm run test:ui
npm run build
npm run package
npm run build:linux
npm run build:mac
```

`build` gera `dist/AveronSMP-Windows-Instalador-<versão>.exe`, um instalador NSIS, seu `.blockmap` e `latest.yml` para atualização automática. `package` gera `dist/AveronSMP-Launcher-Windows.zip`, instruções, licenças e `SHA256.txt`. O empacotamento usa electron-builder e não exige Visual Studio ou compilador C#.

`build:linux` gera AppImage e pacote `.deb`. O AppImage é o formato recomendado e recebe atualizações automáticas; dê permissão de execução (`chmod +x`) e abra-o. O `.deb` integra o launcher ao sistema, mas suas atualizações devem ser instaladas pelo gerenciador de pacotes.

`build:mac` deve ser executado no macOS e gera um `.dmg` universal, o `.zip` usado pelo atualizador e `latest-mac.yml`. O app funciona nativamente em Intel e Apple Silicon. Enquanto o projeto não possui Apple Developer ID, a primeira abertura requer a confirmação descrita em [MACOS.md](docs/MACOS.md).

Os pacotes não possuem certificado comercial de assinatura do Averon. Para uma distribuição reconhecida automaticamente pelo Windows e pelo Gatekeeper, configure os certificados no electron-builder e notarize o app do macOS.

## Estrutura

```text
src/main.cjs       Janela Electron, estado e IPC
src/launcher-update.cjs Atualização do launcher por Releases do GitHub
src/preload.cjs    API limitada exposta à interface
src/game-window.cjs Visibilidade e acompanhamento do jogo
src/engine.cjs     Instalação, reset, perfis e inicialização do jogo
src/microsoft-auth.cjs Login Microsoft, sessão protegida e perfil Java
src/profile-defaults.cjs Preset inicial seguro de opções e configurações dos mods
src/microsoft-config.cjs Client ID público próprio do Averon (pendente)
src/server-status.cjs Consulta Java, ping, cache e atualização do painel
renderer/         HTML, CSS, eventos e animação
assets/           Logo, ícone, fontes, AveronSync e ponte de migração
scripts/          Smoke test, integração opcional e distribuição
tests/           Testes isolados do motor (sem dados do jogador)
licenses/         Licenças de dependências distribuídas
docs/             Guia, preview e validação
dist/             Arquivos gerados, ignorados pelo Git
```

Versões do jogo e servidor ficam em `src/engine.cjs`. O layout está em `renderer/style.css`. As versões C# anteriores continuam disponíveis nas tags 1.x do GitHub.

## Verificações e problemas

O sincronizador atual é o **AveronSync 4.0.6-averonsync.0.15**, fornecido pelo responsável pelo servidor. A migração da base AutoModpack 5 conclui transações pendentes antes da troca e guarda os JARs e o estado antigo em `sync-backups`, fora da pasta do jogo. O verificador Java antigo continua no instalador apenas para essa transição; não é usado com o armazenamento 4.x do AveronSync. Veja [AVERONSYNC.md](docs/AVERONSYNC.md) e a [arquitetura](docs/ARCHITECTURE.md).

`npm test` verifica UUID, manifestos, caminhos, preferências, reset, arquivos ocupados, junctions, ZIPs, downloads e autenticação Microsoft simulada. `npm run test:ui` abre a interface em renderização isolada, testa os controles e a criptografia Windows, e gera screenshots. Todos os dados de teste ficam em `dist/`.

A integração opcional `node scripts/verify-engine.cjs <pasta>` prepara o jogo e abre um cliente de teste. Ela exige uma pasta isolada chamada `electron-install-test` ou `runtime-download-test`, e encerra apenas o cliente que iniciou. Não use a instalação do jogador.

Logs: `%LOCALAPPDATA%\HollowSMP\launcher-error.log`, `neoforge-install.log`, `game-launch.log` e `game\logs`. Instalações interrompidas reaproveitam arquivos verificados quando você tenta novamente. Consulte [a validação](docs/VALIDACAO.md) para os testes e limites.

## Créditos

Monocraft é inspirada no Minecraft, **não a fonte oficial**. AveronSync, AutoModpack legado, Electron, Chromium, electron-updater e adm-zip mantêm suas licenças; veja [THIRD-PARTY.txt](THIRD-PARTY.txt) e [licenses/](licenses/). O pacote também inclui os avisos de terceiros do Chromium.

O código original e a identidade visual do AVERON SMP não recebem licença de reutilização neste repositório. As licenças de terceiros se aplicam aos respectivos componentes.

Projeto independente do AVERON SMP, sem vínculo oficial com Mojang ou Microsoft.
## Enquanto o Minecraft está aberto

O Averon se esconde ao iniciar o Minecraft diretamente, em ambos os modos, e volta quando o jogo encerra. Clicar no **X** ou usar **Alt+F4** durante a partida apenas esconde o launcher, mantendo o jogo e a atividade do Discord funcionando. Sem o Minecraft aberto, o X fecha normalmente. Para abrir o Averon durante a partida, use o ícone perto do relógio: clique duas vezes ou escolha **Mostrar launcher**. Abrir o executável novamente também traz a janela existente. A opção **Sair** na bandeja continua sendo uma saída explícita.

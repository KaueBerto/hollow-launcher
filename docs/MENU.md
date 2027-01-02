# Menu do Minecraft desde a primeira abertura

**Desde a 2.9.44** o menu inicial é do próprio mod AveronOrigins (1.16.0 em diante). O launcher deixou de instalar FancyMenu, Konkrete, Melody e os dois JARs do Drippy Loading Screen, e apaga os que ele mesmo instalou (`retiredMods` no manifesto, conferidos por SHA256). Se `fml.toml` ainda pedir a janela do Drippy, ela volta para `fmlearlywindow`. Os arquivos em `config/fancymenu` ficam, sem uso. O texto abaixo sobre FancyMenu e Drippy descreve as versões anteriores.

O launcher prepara o menu AVERON antes de iniciar o Java, inclusive em uma instalação nova que ainda não conectou ao servidor. O perfil de origem foi `ModrinthApp/profiles/Dev`, fornecido pelo responsável pelo servidor.

Inclui FancyMenu 3.9.14, Konkrete 1.9.9, Melody 1.0.10, Drippy Loading Screen 3.1.5 com seu early-window provider e WaterMedia 3.0.0.23 com Binaries 3.0.0.6. São as versões NeoForge do perfil para Minecraft 1.21.1. Esses arquivos são exclusivos do cliente; nenhum foi instalado no servidor Minecraft.

O manifesto incorporado em `assets/menu-bootstrap-manifest.json` fixa as URLs HTTPS, tamanhos e SHA256 de cada arquivo. Com o resource pack incluído na versão 2.5.1, o download inicial é de aproximadamente 220 MiB, com cache e retomada. O vídeo original de 1,59 GB foi convertido integralmente para H.264 em 1080p/30 fps, com 44,93 segundos e cerca de 32 MB. O áudio foi omitido porque o layout já o deixava mudo. Imagens, logo, botões e posições do menu foram mantidos.

O launcher também define, uma única vez em cada instalação, as teclas do Punchy Moves (`keyBindings` no manifesto): tudo sem vínculo, exceto o editor de câmera em F7. O que o jogador mudar depois é mantido.

Além do pack do servidor, o launcher baixa e ativa o Fluid & Foolish 1.0.1 (animações para o mod Punchy, usado com autorização dos autores; All Rights Reserved).

O launcher baixa para `game/resourcepacks` o mesmo pack que o servidor envia (hoje `AveronSMP-2d12e857e7a0.zip`, o de `resource-pack` em `server.properties`) e o ativa antes de abrir o Minecraft. Quando o nome muda, o pack novo toma o lugar do anterior em `options.txt` e o arquivo antigo instalado pelo launcher é apagado. Apenas a linha `resourcePacks` é alterada: outros packs, teclas, sensibilidade, vídeo e demais opções são preservados. O arquivo original fica em `options-before-menu-resourcepack.txt` antes da primeira alteração. O cadastro do servidor em `servers.dat` já vem com os resource packs do servidor aceitos, então o jogo não pergunta ao entrar. Ao trocar o pack no servidor, atualize `assets/menu-bootstrap-manifest.json` e publique uma nova versão do launcher.

A ativação é registrada no recibo do menu. Depois disso, uma escolha manual de desativar o pack é respeitada, inclusive após Resetar. O reset mantém esse recibo e as opções do jogo; o arquivo ZIP é recuperado novamente quando necessário. Não é preciso entrar no servidor para a textura estar aplicada.

Configurações e layouts existentes não são sobrescritos. Novos arquivos são instalados apenas quando ausentes. A partir da versão 2.8.0, teclas, vídeo e configurações seguras dos mods vêm de um perfil padrão separado, descrito em [PERFIL-PADRAO.md](PERFIL-PADRAO.md). Dados pessoais do FancyMenu, histórico, mundos, bancos de variáveis e estado do editor não são distribuídos. Os caminhos dos recursos são relativos à pasta do jogo. A tela de boas-vindas do FancyMenu já está desativada no preset de origem.

Os arquivos de menu ficam em `game/config/fancymenu`, e o preset da tela de carregamento em `game/config/drippyloadingscreen`. O provider de carregamento é ajustado somente na primeira preparação, mantendo as outras opções de `fml.toml` e um provider diferente que o jogador já tenha escolhido. Recursos de exemplo inexistentes do preset Drippy foram substituídos pela logo e fundo reais.

Antes de abrir o jogo, o launcher conclui a transação pendente do AutoModpack. Se o AutoModpack passar a entregar algum desses mods, a cópia idêntica instalada pelo launcher na pasta `mods` é retirada para evitar duplicação; arquivos diferentes são preservados e a abertura é bloqueada com uma mensagem. A projeção e o registro de propriedade do AutoModpack não são editados. O recibo `menu-defaults-installed.json` registra os JARs instalados pelo launcher.

Uma segunda preparação completa foi testada com downloads desativados e não fez requisições. A instância isolada chegou à tela principal personalizada sem entrar em servidor, e o WaterMedia confirmou a reprodução H.264 com aceleração por hardware. A validação não incluiu uma sessão de jogo no servidor.

![Menu na primeira abertura](minecraft-menu.png)

## Atualizar o preset

Publique os novos arquivos com nomes derivados do SHA256 e atualize o manifesto no código, mantendo os endereços anteriores disponíveis para launchers antigos. Em seguida, gere e publique uma nova versão do launcher. Esta primeira integração instala padrões quando ausentes; não força a substituição de layouts ou preferências que os jogadores já tenham editado.

## Diagnóstico de abertura

Na versão 2.5.2, o modo Nickname usa uma chamada direta do Java quando o comando cabe com segurança no limite do Windows. Os caminhos absolutos de bibliotecas e módulos são preservados para o NeoForge reconhecer as mesmas localizações. Comandos muito longos e contas Microsoft usam o arquivo protegido de argumentos; os tokens Microsoft não são passados na linha de comando do processo.

Um encerramento com erro ou nos primeiros 15 segundos mostra um aviso com o código de saída e o motivo disponível no log. O botão **Abrir logs** seleciona `game-launch.log` no Explorer. A restauração da janela do launcher após o Minecraft fechar continua funcionando. Essa mudança fornece uma alternativa para testar e melhora o diagnóstico; sem o log do computador afetado, não confirma a causa de uma falha específica.

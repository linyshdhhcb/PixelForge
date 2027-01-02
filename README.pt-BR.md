<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[Documentação](docs/README.md) · [Escopo dos testes](docs/architecture/capabilities.md) · [Histórico de alterações](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

Com o **PixelForge**, você pode usar o **ACP** para pedir ao **Codex, Claude Code ou OpenCode** no seu computador que crie recursos para jogos. Descreva um sprite 2D, uma animação, um efeito de magia ou um modelo 3D de voxels. Também dá para conectar sua própria API de LLM ou desenhar à mão no editor de pixel art de código aberto.

![Forja de pixel art do PixelForge com uma fazenda, um mecha e um cavaleiro de masmorra](docs/media/banner.png)

<p align="center">
  <a href="#conecte-um-agente-local-via-acp">Conectar via ACP</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">Testar o PixelForge online</a> · <a href="https://linyshdhhcb.github.io/PixelForge/en/guide/">Tutorial de pixel art</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">Baixar para Windows x64</a> · <a href="#início-rápido">Executar a partir do código-fonte</a> · <a href="#funcionalidades">Comparar edições</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## Conecte um agente local via ACP

Use o **aplicativo para Windows** ou [execute o código-fonte](#início-rápido). A demonstração online não pode iniciar programas no seu computador. O PixelForge envia seu pedido via [ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction) e transforma as instruções de desenho do agente em recursos de jogo.

Entre na conta do agente e confirme que ele responde a uma pergunta por conta própria. Escolha **uma** opção abaixo.

| Agent | O que instalar | Executável | Argumentos |
| --- | --- | --- | --- |
| Codex | [Adaptador ACP para Codex](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | Deixe em branco |
| Claude Code | [Adaptador ACP para Claude](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | Deixe em branco |
| OpenCode | [O OpenCode CLI já inclui ACP](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. Abra **Modelos e agente** → **Agente local** → **Buscar agentes instalados**. Clique em **Usar** ao lado do agente.
2. **Não apareceu?** Clique em **Abrir registro ACP**, procure o adaptador e clique em **Instalar** se disponível. Instale apenas programas confiáveis, pois eles usam as permissões da sua conta.
3. Clique em **Testar conexão ACP** e, se funcionar, em **Salvar agente**. O PixelForge usa a conta do agente. Não é preciso preencher a chave da API de Chat. Testes e geração podem consumir sua cota ou gerar cobranças.
4. Na página inicial, digite “Desenhe um baú de 32×32 pixels com fecho dourado e fundo transparente” e clique em **Criar projeto**. Depois peça “Abra a tampa e mantenha o fecho dourado”. Compare as versões antes de aprovar.

**ACP ou MCP?** Use ACP para o PixelForge chamar seu agente. Use MCP para o agente chamar as ferramentas do PixelForge.

**Configuração manual.** Em **Inserir comando personalizado**, dê um nome ao agente e siga a tabela. Para o OpenCode, use `opencode` como comando e `acp` em uma linha dos argumentos. No Windows, use o caminho completo do `.exe`. Para um adaptador JS, use `node` e passe o caminho do script como primeiro argumento. Se falhar, confira o login e o suporte a ACP v1 e chamadas de ferramentas.

**Prefere sua API?** Selecione **Agente integrado** e clique em **Salvar agente**. Em **Modelo de chat ou programação**, informe provedor, Base URL, Model ID e chave da API. Clique em **Testar conexão** e em **Salvar modelo**. Para desenhar à mão, escolha **Desenho livre** na página inicial.

## Exemplos e idiomas

**8 projetos de exemplo e 979 recursos para baixar, incluindo 510 animações e 469 imagens estáticas.** A biblioteca agrupa as etapas de cada habilidade em um só cartão e exibe 911 cartões no total. O [manifesto do pacote inicial](starter/manifest.json) inclui na contagem total 68 recursos das etapas e lista 1969 arquivos de mídia distintos.

**Idioma da interface** · Na versão web, no aplicativo para Windows (v0.3.6) e ao executar o PixelForge a partir do código-fonte, use a barra de ferramentas para escolher entre chinês simplificado, inglês, japonês, coreano, espanhol, português do Brasil e russo. O idioma inicial segue as preferências do navegador. O navegador salva sua escolha para este site. Ao reiniciar o aplicativo para Windows, talvez seja preciso selecionar o idioma de novo. O texto digitado é preservado e os cinco novos idiomas usam a configuração de planejamento em inglês.

## Desenhe e anime sem chave de API

Na página inicial, escolha **Desenho livre**. A tela transparente começa em 32 × 32 e pode ter 16, 64 ou 128 px por lado. O navegador mantém um rascunho por tamanho. Limpar os dados do site apaga esses rascunhos.

Desenhe em camadas separadas. Duplique um quadro e ative a casca de cebola para ajustar a pose. Defina a duração de cada quadro e exporte um PNG, PNG animado (APNG) ou folha de sprites.

**Edição de projetos no Windows e na versão do código-fonte.** Abra o retoque de um recurso e salve o projeto para manter camadas e quadros no servidor local. Renomeie e reordene fases, mova quadros entre elas e defina quando os eventos disparam. Salve e aprove a versão candidata para reproduzir a animação inteira ou cada fase na biblioteca e voltar à edição.

## Preciso de uma chave de API?

Mesmo sem uma chave, você pode [explorar e baixar recursos de exemplo](https://linyshdhhcb.github.io/PixelForge/library/), [experimentar três jogos](#experimente-os-jogos) e [baixar a demo do Godot 4.3](https://linyshdhhcb.github.io/PixelForge/starter/).

- **Gerar no navegador** · Use sua própria chave de API de um serviço de Chat compatível com a OpenAI. O modelo escreve os comandos de desenho e o PixelBolt renderiza de 1 a 4 PNGs estáticos por lote no navegador. [Configuração e implantação da versão web](docs/pages.md)
- **Gerar localmente** · Instale o [aplicativo para Windows](desktop/README.md) ou [hospede o PixelForge no seu computador](#início-rápido). Configure um modelo de Chat/Coding ou use um agente ACP local já autenticado. O modelo de imagem é opcional.

## Da descrição inicial à revisão

- **Antes de gerar** · No ambiente de trabalho local, confira o tipo de recurso, o custo estimado e a disponibilidade do modo 3D antes de confirmar a execução.
- **Se a execução for interrompida** · Se a conexão local cair, recarregue a mesma aba e verifique se a tarefa já existe antes de tentar de novo. Na demonstração online, mantenha a aba aberta sem recarregar. Baixe as imagens prontas e tente novamente apenas os itens com falha na lista.
- **Antes de exportar** · Compare duas revisões na biblioteca, realce os pixels que mudaram e inspecione uma área na resolução original. Para obter os arquivos VOX e GLB de um recurso 3D, baixe o pacote do modelo.

## Galeria de modelos 3D de voxels

[Baixe modelos de voxels e saiba quais arquivos usar em jogos 2D e 3D](https://linyshdhhcb.github.io/PixelForge/en/voxel/)

Em um novo ambiente de trabalho local, abra **Library → 3D 体素 · 造物工坊**. Selecione um modelo para girá-lo, examinar suas fatias ou baixar os arquivos GLB e VOX e um ZIP com as oito vistas. As gravações sem áudio feitas no OBS mostram o fluxo de trabalho no navegador com os tempos de espera reduzidos.

| Carro esportivo vermelho | Caça bimotor | Chalé com telhado verde-azulado |
| :---: | :---: | :---: |
| ![Carro esportivo vermelho · 360°](docs/media/voxel/roadster.gif) | ![Caça bimotor · 360°](docs/media/voxel/fighter.gif) | ![Chalé com telhado verde-azulado · 360°](docs/media/voxel/cottage.gif) |
| [Ver como é gerado](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [Baixar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [Ver como é gerado](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [Baixar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [Ver como é gerado](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [Baixar ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>Folhas de sprites com oito vistas</summary>

**Carro esportivo vermelho**

![Carro esportivo vermelho](docs/media/voxel/roadster.png)

**Caça bimotor**

![Caça bimotor](docs/media/voxel/fighter.png)

**Chalé com telhado verde-azulado**

![Chalé com telhado verde-azulado](docs/media/voxel/cottage.png)

</details>

## Experimente os jogos

Assista aqui aos vídeos de um minuto ou jogue com teclado e mouse. As gravações sem áudio feitas no OBS mostram encontros selecionados e usam comandos automatizados por scripts.

### Yimu Xiantian

Cuide da fazenda, prepare elixires e cultive sua energia espiritual · [**Jogar**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![Sprites, plantações e ferramentas de Yimu Xiantian](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### Steel Embers

Construa torretas e enfrente o enxame · [**Jogar**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![Mecha, inimigos e armas de Steel Embers](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### Abyss Blade

Lute para atravessar os dez andares da masmorra · [**Jogar**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [MP4 original](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![Herói, guardiões e equipamentos de Abyss Blade](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## Ambiente de trabalho do PixelForge

| Página inicial | Configurações do modelo (valores de exemplo) |
|:---:|:---:|
| [![Criar um projeto a partir de uma descrição ou de um modelo de projeto](docs/media/home.png)](docs/media/home.png) | [![Configurações do modelo (valores de exemplo)](docs/media/models.png)](docs/media/models.png) |

| Visão geral do projeto | Bancada de trabalho do agente |
|:---:|:---:|
| [![Visão geral do projeto](docs/media/workbench.png)](docs/media/workbench.png) | [![Bancada de trabalho do agente](docs/media/agent.png)](docs/media/agent.png) |

| Biblioteca de recursos | Detalhes do recurso e quadros da animação |
|:---:|:---:|
| [![Biblioteca de recursos](docs/media/library.png)](docs/media/library.png) | [![Detalhes do recurso e quadros da animação](docs/media/detail.png)](docs/media/detail.png) |

## Funcionalidades

| Funcionalidade | Navegador | Ambiente de trabalho local |
| --- | --- | --- |
| Desenho livre | Camadas, animação quadro a quadro, PNG, APNG e folhas de sprites | Camadas, animação quadro a quadro, PNG, APNG e folhas de sprites |
| Jogos | Jogue as três demos sem precisar de uma chave | Execute os mesmos jogos a partir de arquivos locais |
| Testar um exemplo | Apenas na versão local | Edite um sprite, reproduza uma animação ou gire um modelo de voxels sem configurar um provedor de modelos |
| Biblioteca de recursos | Pesquise exemplos, visualize animações e baixe recursos | Você também pode gerenciar os recursos gerados e examinar as revisões |
| Modelos | Use sua própria chave de API de Chat compatível com a OpenAI | Modelos Chat e Coding, modelo Image opcional e agentes ACP locais |
| Geração com PixelBolt | De 1 a 4 PNGs estáticos por lote, de 16 × 16 a 64 × 64 | Sprites, quadros de animação e tiles automáticos |
| Voxels 3D (experimental) | Disponível no ambiente de trabalho local | Empilhe camadas de pixels, gire o modelo e exporte em GLB, VOX e PNG |
| Projetos | Crie projetos, adicione recursos e exclua lotes | Planeje lotes, confira a qualidade, repita tarefas e compare revisões |
| Bancada de trabalho do agente | Apenas na versão local | Crie sprites, animações e recursos de voxels na tela de desenho. Abra Workflow tools para acessar as seis visualizações do projeto e volte com Agent workbench. Aprove as edições validadas do modelo de voxels antes de baixá-lo. |
| Tela de desenho e retoque | Ambiente de trabalho local | Organize os recursos na tela. Edite camadas, quadros, fases de efeitos e eventos. Salve o projeto ou envie uma versão para aprovação. |
| Ferramentas avançadas | Visualize animações e efeitos existentes | Camadas do Aseprite, animação esquelética, efeitos e mapas de tiles |
| Exportação e reutilização | Salve os PNGs gerados e baixe receitas de exemplo e a demo do Godot | Importe receitas, empacote as revisões aprovadas e exporte cenas compatíveis para o Godot |
| Armazenamento | IndexedDB no navegador atual | Banco de dados SQLite e arquivos de recursos locais |
| Ferramentas de desenvolvimento | Requer o serviço local | MCP, CLI e SDK |

**Gerar online** · [Configure o Chat](https://linyshdhhcb.github.io/PixelForge/settings/), salve as configurações e selecione **Open projects** na mesma aba. Dê um nome ao projeto, descreva os sprites e inicie a geração. Clique em uma prévia para baixar o PNG.

O navegador envia sua chave e suas instruções diretamente ao serviço selecionado. Use uma chave com permissões limitadas e um endpoint HTTPS confiável com suporte a CORS. Os testes e a geração podem ter custo. Ao recarregar a página, a chave é apagada. Baixe os recursos antes de limpar os dados do site, pois isso exclui os [projetos do navegador](https://linyshdhhcb.github.io/PixelForge/studio/).

## Início rápido

Instale o Git, o Node.js 20.9+ e o Bun 1.4.5+. Abra um novo terminal.

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[Página inicial](http://127.0.0.1:3001/) · [Biblioteca](http://127.0.0.1:3001/library) · [Jogar a demo](http://127.0.0.1:3001/starter)

No ambiente de trabalho local, selecione **Try a sample** em Home ou em Agent workbench quando estiver vazio. Você pode editar o regador de 32 × 32 de *Yimu Xiantian* sem usar um modelo. Com um clique, mude a cor para laranja quente ou azul-gelo. Você também pode desenhar pixel a pixel, desfazer ou refazer uma alteração ou restaurar o original.

- **Animation** reproduz um ciclo de repouso de quatro quadros. Avance quadro a quadro, baixe a tira de sprites ou edite uma cópia de um dos quadros. A tira original permanece intacta.
- **3D voxel** abre oito vistas de um chalé. Selecione **3D model** para girar o modelo e ajustar o zoom com WebGL 2. Se o navegador não oferecer esse suporte, use as oito vistas ou baixe o ZIP original com os arquivos VOX e GLB.

Baixe o PNG editado antes de trocar de exemplo ou fechar a janela. Os exemplos nunca alteram seu projeto.

Você não precisa de uma chave para explorar os exemplos, jogar ou baixar recursos de exemplo. A instalação só carrega os dados iniciais em um ambiente de trabalho novo. Para começar com o ambiente vazio, defina `PIXELFORGE_STARTER_DATA=0` antes da primeira execução.

Troque o idioma no cabeçalho. Aproxime-se do portão para ativar o portal ou pressione a barra de espaço para lançar um feitiço. Em dispositivos móveis, use os controles por toque. Para executar o exemplo no Godot 4.3, descompacte o arquivo, abra `project.godot` e pressione F5.

![Portal da masmorra em velocidade real](docs/media/desktop-chime.gif) **64 × 64 · 6 quadros · 0.6 s**

[Dispositivos móveis](docs/media/mobile-scene.png) · [Projeto do Godot](starter/godot.zip) · [Galeria offline (abrir localmente)](docs/media/index.html)

## Crie seu primeiro recurso

1. Em Models & Agents, configure um modelo de Chat/Coding compatível com a OpenAI ou selecione um agente ACP local já autenticado. O provedor de imagens (Image) é opcional.
2. Em Home, escolha **Start with a template** ou digite a descrição abaixo. A seleção de um modelo de projeto apenas preenche o editor. Leia a nota de uso e clique em **Create project**. Marque **Review plan first** em **Options** para conferir as variantes antes de começar a desenhar. O planejamento pode gerar cobranças.

   > Desenhe um lampião de latão de 32×32 para um jogo de fantasia com visão de cima. Use fundo transparente, luz vinda do canto superior esquerdo, uma alça bem definida e um brilho quente de cor âmbar no centro.

3. Acompanhe na bancada de trabalho como o agente planeja, renderiza e verifica os resultados. Experimente pedir “Adicione uma pátina esverdeada à base e mantenha a alça”. Compare as revisões antes de escolher uma proposta.
4. Confira os resultados em Review. Em Delivery, baixe a revisão aceita como arquivo individual ou pacote. Nas cenas compatíveis, confira a posição dos elementos antes de exportar para o Godot.

Na página Delivery da versão local, abra a prévia do ZIP portátil para conferir os tamanhos, as dependências de execução e se falta algum arquivo. Selecione **Godot characters and items** para obter as bases dos personagens, os clipes de animação e os itens, ou **Playable Godot project** para uma cena aprovada. No Windows, descompacte o ZIP em um caminho curto antes de abrir o projeto. Para obter os arquivos VOX e GLB, use o ZIP individual do modelo de voxels. O ZIP portátil inclui apenas a imagem de capa de cada recurso de voxels.

Se pedir um modelo de voxels com 2D selecionado, clique em **Switch to 3D**. O texto fica salvo e a geração ainda não começa. Ajuste a grade e o tamanho de cada vista em **Options** ou mantenha os valores padrão. Quando estiver pronto, clique em **Create project**. Na área de trabalho, **Export** seleciona por padrão o ZIP completo do modelo. Para uma imagem plana, peça um sprite 2D em estilo voxel.

Ao lado do campo de instruções, confira o resultado solicitado e o uso do modelo antes de enviar o pedido. As edições rápidas preenchem um rascunho. Confira a revisão e selecione Edit para enviar as alterações. Em Details, alterne entre as revisões aprovadas para visualizar ou baixar um arquivo específico. Aprove a proposta antes de exportá-la.

Na área de trabalho local, abra um sprite aprovado de 64 × 64 com o personagem em pé e selecione **Make idle animation**. No celular, abra **Details** primeiro. Clique no queixo ou na borda inferior do capacete para posicionar a guia. Confira a direção, a mão dominante e o traço distintivo e aprove o desenho. Confirme novamente para criar um ciclo de respiração de quatro quadros. Após a aprovação, baixe o GIF ou a folha de sprites PNG diretamente. Tudo é processado no dispositivo, sem chamar o modelo. Use fundo transparente e deixe pelo menos uma linha vazia acima da cabeça.

Com `PIXELFORGE_VOXEL=1` no modo Agent local, selecione um único PNG aprovado e escolha **Make a static voxel model**. O sprite precisa ter fundo transparente, uma única forma contínua e pelo menos duas cores. Ajuste a profundidade, as bordas e as cores da parte de trás. A ferramenta local estima as superfícies ocultas a partir da silhueta frontal sem enviar a imagem a um modelo. Confira as oito vistas, gire a proposta e aprove-a para editar as fatias ou baixar o ZIP do modelo de voxels. O resultado é um objeto estático sem esqueleto nem animação.

Escolha um quadro ou um ângulo antes de adicionar uma animação ou um modelo de voxels à tela de desenho. Ao fechar Retouch, você recupera a camada selecionada, o nível de zoom e o histórico de ações que pode desfazer. Ao aprovar uma edição, as camadas existentes continuam vinculadas à revisão original. O PNG transparente exportado exclui o fundo de referência.

Se a bancada de trabalho não conseguir confirmar um envio, confira o histórico de tarefas antes de tentar de novo. Se o armazenamento de sessão estiver disponível, recarregue a mesma aba para recuperar a descrição do projeto cujo envio ficou sem confirmação. O navegador não a envia de novo.

## Voxels 3D experimentais

Gere um único elemento estático, como um objeto, uma arma, uma planta, uma construção ou um personagem. O aplicativo para Windows inclui o Python e vem com o modo 3D ativado por padrão. Instalações a partir do código-fonte exigem o Python 3.10+ no PATH. Configure um modelo de Chat/Coding ou um agente ACP local. Não é necessário usar um modelo de imagens (Image) nem fazer inferência na GPU. As chamadas ao modelo e as novas tentativas podem gerar cobranças.

Apenas para instalações a partir do código-fonte, execute estes comandos na mesma janela do PowerShell.

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

Escolha 3D voxel em Home ou na bancada de trabalho e descreva um único elemento. Examine o modelo de oito ângulos na biblioteca ou expanda Explore slices para girá-lo e ajustar o espaçamento entre as fatias. Baixe o ZIP do modelo de voxels para obter os arquivos VOX e GLB, a tira PNG com as fatias ordenadas de baixo para cima, o atlas, a capa, a receita e os metadados. O ZIP do projeto inclui apenas a capa. Em Agent, abra Slices em um modelo editável aprovado, pinte ou apague em uma camada, visualize as oito direções e aprove a nova revisão. As revisões anteriores mantêm os arquivos originais.

Confira as proporções e os detalhes antes de publicar. As verificações automáticas avaliam a integridade dos arquivos e a conexão entre os voxels. Ainda não há suporte a animações, criação em lote ou exportação de cenas. [Fluxo de trabalho e notas dos testes](docs/development/voxel/README.md)

## Destaques técnicos

- **Planejamento** · O compilador de variantes verifica direções, ações, etapas e dependências. As listas longas são divididas automaticamente em lotes. As tarefas independentes são executadas em paralelo e as demais aguardam as verificações das tarefas das quais dependem.
- **Recuperação** · Os processos de trabalho usam reservas temporárias de tarefas e pontos de verificação. Os planos fixam as versões dos motores para as novas tentativas. Execute novamente as partes afetadas e use o ID de rastreamento para localizar as entradas correspondentes nos logs da API e do processo de trabalho.
- **Revisões** · Mantenha os resultados anteriores, compare as propostas e entregue um conjunto consistente de revisões aprovadas. A biblioteca reproduz as animações completas das habilidades e permite consultar cada etapa na visualização de detalhes.
- **Receitas portáteis** · Examine a receita de um recurso e, em Home, importe o ZIP para um projeto separado. O pacote inclui os pixels indexados, a paleta, os retângulos dos quadros, a duração de cada quadro, as dependências e uma prévia em PNG. Os comandos privados do motor ficam de fora. Se você importar a receita de novo, a cópia existente será reutilizada.

[Baixar a receita do portal](docs/media/desktop-recipe.zip)

![Inspetor de receitas](docs/media/desktop-recipe.png)

## Motores de geração

| Motor | Função |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | Rasteriza a geometria e os quadros-chave definidos pelo agente para criar sprites, animações e tiles automáticos. |
| Aseprite | Oferece camadas nativas e arquivos-fonte editáveis como opção. |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | Valida os esqueletos, as camadas e as linhas do tempo e seleciona uma amostra de quadros para a prévia. |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | Combina as etapas renderizadas com o Pixelbolt para formar um efeito completo. |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | Cria mapas a partir de grades, estradas, tiles e objetos posicionados na cena. |
| [Image Provider](src/server/generation/engines/image-engine.ts) | Normaliza imagens estáticas de um modelo de imagem independente. |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | Agrupa quadros em folhas de animação. Os antigos personagens do PPAE e layouts do WFC são mantidos como dados de teste de versões anteriores. |

### Aseprite

Instale o Aseprite no computador que executa o processo de trabalho, adicione o executável ao PATH ou configure `PIXELFORGE_ASEPRITE_PATH` e reinicie. Selecione Aseprite em Home ou defina a preferência do próximo plano em Scope. Objetos estáticos, ícones e animações simples de objetos em 32×32 e 64×64 são habilitados quando o Aseprite passa no teste de salvamento sem interface gráfica. Baixe o arquivo `.aseprite` da revisão correspondente em Library ou Delivery.

A revisão visual opcional usa o Codex já autenticado e procura o executável no PATH ou em `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH`. O orçamento de cada plano prevê uma criação e uma revisão por item. O processo de trabalho salva um rascunho validado antes de revisar os quadros-chave. As edições locais precisam passar pelas verificações nativas. Se a revisão for interrompida, é possível recuperar o rascunho.

### DeepSeek + Pixelbolt

O DeepSeek escreve os comandos de desenho. Defina `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` em `.env` e reinicie para pesquisar receitas locais, testar objetos de exemplo na tela de desenho de destino e conferir as partes móveis nas ações dos personagens. A configuração de exemplo ativa esse recurso. Se a variável for omitida, ele fica desativado.

[Referências](resources/pixelbolt-art/README.md) · [Biblioteca](resources/pixelbolt-art/library/README.md)

## Tecnologias

| Camada | Componentes |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| Armazenamento e tarefas | SQLite, SHA-256 CAS, Worker |
| Mídia | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| Testes | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

Na página MCP, copie as configurações locais de stdio para o Codex ou o Claude Code. A CLI e o SDK compartilham a API de produção da versão web. Substitua `prj_PROJECT` pelo ID do seu projeto. [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## Estrutura do repositório

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    Planejamento e sessões
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   Compilador de variantes
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     SQL de inicialização, arquivos de mídia e cena de exemplo
├─ resources/   Referências de desenho
├─ vendor/      Componentes de terceiros
├─ scripts/     Serviços e migrações
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## Operações

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- Confira se a porta de `PIXELFORGE_API_ORIGIN` corresponde a `PORT` (API 3000). A versão web usa `PIXELFORGE_WEB_PORT` (3001). [Status do serviço](http://127.0.0.1:3000/api/v1/health)
- A API e o processo de trabalho compartilham `PIXELFORGE_DATA_DIR` (`data/`). Defina o grau de paralelismo com `PIXELFORGE_GENERATION_CONCURRENCY` e o caminho do Bun com `PIXELFORGE_BUN`.
- Consulte `.pixelforge/launcher.log` e `logs/yyyy-mm-dd/local-*.log`. Para alterar o diretório de logs, configure `PIXELFORGE_LOG_DIR`.

[Variáveis de ambiente](.env.example) · [Atualização e reversão](docs/guides/operations.md)

## Como contribuir

Ao relatar um problema, inclua o texto que você usou para reproduzi-lo, o status da tarefa e as mensagens de erro sem dados confidenciais. Edite o modelo compartilhado e gere os arquivos novamente em todos os idiomas. Ao substituir o pacote inicial, atualize o hash de referência e verifique a primeira execução e a reinicialização a partir de um banco de dados vazio.

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [Guia](CONTRIBUTING.md) · [Testes](docs/development/testing.md) · [Manifesto do pacote inicial](starter/manifest.json) · [Segurança](SECURITY.md)

## Licença

[MIT](LICENSE) · [Termos de uso de componentes de terceiros e exemplos](THIRD_PARTY_NOTICES.md)

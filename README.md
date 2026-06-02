# Azure Task Creator

CLI em Node.js para ler o arquivo `tarefas.json`, localizar um `Product Backlog Item` pelo nome no Azure DevOps e criar `Task` filhas dentro dele.

## Requisitos

- Node.js 18.17 ou superior
- PAT do Azure DevOps com permissao de Work Items para leitura e escrita

## Instalacao

```bash
npm install
```

Preencha o arquivo `.env` com o seu PAT e ajuste os valores se necessario.

## Variaveis de ambiente

- `AZDO_ORG_URL`: URL base da organizacao. Exemplo: `https://dev.azure.com/aguiabrancacomercio`
- `AZDO_PROJECT`: nome do projeto alvo
- `AZDO_PAT`: PAT usado na autenticacao
- `AZDO_PARENT_WI_TYPE`: tipo do work item pai. Default: `Product Backlog Item`
- `AZDO_CHILD_WI_TYPE`: tipo do work item filho. Default: `Task`
- `AZDO_DRY_RUN`: `true` para nao criar itens e apenas simular
- `AZDO_ENVIROMENT_TAG_MAP`: objeto JSON stringificado com o mapa `ambiente -> tag` usado para preencher tags das tasks. Alias aceito: `AZDO_ENVIRONMENT_TAG_MAP`
- `AZDO_API_VERSION`: versao da API REST. Default: `7.1`
- `AZDO_TIMEOUT_MS`: timeout por requisicao
- `AZDO_RETRY_COUNT`: retries para `429` e `5xx`
- `TASKS_FILE`: caminho do arquivo JSON de entrada

Exemplo generico de configuracao no `.env`:

```env
AZDO_ENVIROMENT_TAG_MAP={"ambiente-a":"Tag A","ambiente-b":"Tag B"}
```

## Uso

Gerar o `tarefas.json` a partir dos arquivos Markdown em `tarefas_resultantes`:

```bash
yarn fill-tarefas
```

Primeira execucao recomendada:

```bash
npm run dry-run
```

Consultar no Azure os IDs das tasks ja existentes e gravar esses IDs no `tarefas.json`:

```bash
yarn get-ids
```

Executar apenas uma historia especifica:

```bash
node src/index.js --dry-run --story "[PRECIFICAÇÃO] Alerta e histórico de avaliações por placa"
```

Consultar IDs apenas para uma historia especifica:

```bash
node src/getIds.js --story "[PRECIFICAÇÃO] Alerta e histórico de avaliações por placa"
```

Criacao real:

```bash
npm run apply
```

## Comportamento

- O comando `fill-tarefas` le todos os `.md` em `tarefas_resultantes`, extrai as tasks da secao `6. Tasks por Repositório/Componente` e recria o `tarefas.json` agrupado pelo titulo da historia
- Busca o PBI por titulo exato usando WIQL
- Se mais de um PBI for encontrado, usa o primeiro retornado em ordem de `ChangedDate` desc e registra warning
- Copia `Area Path` e `Iteration Path` do PBI pai para a Task filha
- Pula tasks duplicadas quando ja existe uma Task filha com o mesmo titulo normalizado sob o mesmo pai
- Em `dry-run`, consulta o Azure DevOps normalmente, mas nao cria itens
- Em `get-ids`, consulta o Azure DevOps, localiza as tasks filhas ja existentes e grava o campo `id` em cada objeto do `tarefas.json`

## Observacoes

- O gerador do `tarefas.json` remove marcadores tecnicos no inicio das tasks, como codigos entre crases, e ignora sufixos de rastreabilidade para manter o JSON limpo.
- O comando `get-ids` regrava o `tarefas.json` com os IDs encontrados. Se uma task nao for encontrada sob a historia correspondente, o campo `id` dela e removido para evitar dado obsoleto.
- A URL de sprint ou taskboard nao entra nas chamadas REST. O codigo usa apenas a URL base da organizacao configurada em `AZDO_ORG_URL`.
- Se o processo do Azure DevOps exigir campos obrigatorios adicionais para `Task`, ajuste o payload de criacao em `src/azureDevopsClient.js`.
- Se quiser alterar as tags por ambiente, ajuste apenas o valor de `AZDO_ENVIROMENT_TAG_MAP` no `.env`.
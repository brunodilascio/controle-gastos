# 💸 Controle de Gastos compartilhado (com WhatsApp)

App para duas pessoas (casal/família) controlarem gastos juntas:

- **Lançamento pelo WhatsApp**: mande `mercado 235,90` e pronto.
- **Limites mensais por categoria**, com avisos ao atingir 80% e 100%. O aviso vai **para as duas pessoas**.
- **Dashboard web**: gasto x limite, ritmo do mês, projeção, por categoria, por pessoa e histórico de 6 meses.
- Os dados ficam num só banco, então os dois veem a mesma coisa.

## Mensagens aceitas no WhatsApp

| Mensagem | O que faz |
|---|---|
| `mercado 235,90` · `gastei 42 no ifood` · `uber 18,50` | registra o gasto (categoria detectada por palavra-chave) |
| `uber 20 ontem` · `farmácia 60 15/11` | registra com data |
| `presente 120 #lazer` | força a categoria |
| `resumo` | total do mês, limites e quanto cada um gastou |
| `limites` / `limite mercado 1500` | consulta / altera limite |
| `ultimos` · `desfazer` · `categorias` · `ajuda` | outros comandos |

## Rodando localmente

Precisa de Node.js 22.13 ou mais recente (usa o SQLite embutido no Node).

```bash
npm install
cp .env.example .env   # edite nomes, telefones e senha
npm start              # http://localhost:3000
```

Mesmo sem o WhatsApp configurado, dá para testar tudo pelo **Simulador do WhatsApp** no dashboard.
Para rodar os testes: `npm test`.

## Conectando o WhatsApp (WhatsApp Cloud API da Meta)

1. Crie um app em <https://developers.facebook.com> do tipo **Business** e adicione o produto **WhatsApp**.
2. Em *WhatsApp > API Setup*, copie o **Phone number ID** e gere um **token permanente** (via System User no Business Manager).
   Preencha `WHATSAPP_PHONE_NUMBER_ID` e `WHATSAPP_TOKEN` no `.env`. Copie também o **App Secret** (*App settings > Basic*) para `WHATSAPP_APP_SECRET`.
3. Publique o servidor com HTTPS (Render, Railway, Fly.io, uma VPS…). Para testar localmente, use `ngrok http 3000`.
4. Em *WhatsApp > Configuration > Webhook*: URL `https://SEU-DOMINIO/webhook`, Verify token = o valor de `WHATSAPP_VERIFY_TOKEN`.
   Assine o campo **messages**.
5. No modo de teste, cadastre os dois celulares como destinatários permitidos. Em produção, use um número próprio para o "bot".
6. Coloque os dois números em `MEMBERS` (formato `Nome:55DDDNUMERO`). Mensagens de outros números são ignoradas.

> **Sobre os avisos para a outra pessoa:** a Meta só permite mensagens livres até 24h depois da última mensagem
> que a pessoa enviou ao bot. Se quem recebe o aviso não falou com o bot nesse período, ele não chega. Para garantir,
> crie um *message template* aprovado.
>
> **Custos:** responder mensagens que o usuário iniciou ("service conversations") é gratuito na Cloud API. Confira a tabela atual da Meta.

## Estrutura

```
src/server.js    rotas: webhook do WhatsApp, API REST, dashboard (com senha)
src/service.js   regras: lançamentos, resumo, alertas de limite
src/parser.js    interpreta as mensagens em português
src/whatsapp.js  envio de mensagens e validação de assinatura da Meta
src/db.js        SQLite: membros, categorias (limites/palavras-chave), gastos
public/index.html dashboard
```

## Próximos passos sugeridos

- Ler **foto de comprovante / áudio** (WhatsApp manda mídia; dá para usar um modelo de IA para extrair valor e descrição).
- Interpretar mensagens livres com IA quando as regras não entenderem.
- Gastos recorrentes (aluguel, assinaturas) e parcelamentos.
- Resumo automático semanal enviado aos dois.
- Importação de extrato/fatura (OFX/CSV).

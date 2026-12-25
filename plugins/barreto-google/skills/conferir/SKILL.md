---
name: conferir
description: Confere a produção ou o teste do Barreto Flow no Google Cloud e no Firebase. Use quando perguntarem se o site está no ar, se a publicação deu certo, por que o login falha ou que erros apareceram.
---

1. Rode `servicos`, `publicacoes` e `registros`. Para problema de login, rode também `login`. Para regras, rode `regras` e compare com `firestore.rules`.
2. Comece pela conclusão: no ar ou fora, qual revisão atende e se a última publicação passou.
3. Aponte: revisão no ar diferente da mais nova, publicação com falha, erro repetido, e domínio do serviço fora dos `dominios_autorizados`.
4. Os horários vêm em UTC. Informe no horário de Brasília.

As consultas só leem. Para corrigir, mostre o comando de `docs/SAO-PAULO.md` e espere autorização. Registro pode conter nome de cliente: não copie para commit, pull request ou arquivo do repositório.

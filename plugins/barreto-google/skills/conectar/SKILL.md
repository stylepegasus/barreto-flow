---
name: conectar
description: Liga ou conserta o acesso do Claude ao Google Cloud e ao Firebase do Barreto Flow. Use quando a consulta "conexao" falhar ou quando pedirem para conectar o Google.
---

1. Rode a consulta `conexao`. Se tudo der OK, diga isso e pare.
2. Erro 401 em tudo: falta a credencial. Conduza o usuário por `docs/PLUGIN-GOOGLE.md`, um passo por vez. Quem roda o script e cola a chave é ele.
3. Erro 403 em parte: informe a permissão que o Google citou. Rodar de novo `criar-acesso.sh` atualiza o papel.
4. "API desligada": informe qual. Não ligue API sem autorização.

Nunca peça para colar a chave na conversa nem a grave no repositório, que é público.

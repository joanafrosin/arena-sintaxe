         # 🔬 Arena da Sintaxe

Jogo interativo de Língua Portuguesa focado em sintaxe, morfologia, regência, crase, concordância e pontuação para concursos públicos.

👉 **[Jogar agora no GitHub Pages](https://joanafrosin.github.io/arena-sintaxe/)**

---

## 🎮 Modos de Jogo (330 desafios)

### 1. Trilha Campanha — 5 Níveis (130 desafios)
Cada fase apresenta uma mecânica diferente e um **👑 Desafio Chefão** (5 desafios com 3 vidas) para avançar — ou jogue qualquer fase imediatamente ativando o **Modo Livre**:

| Nível | Nome | Mecânica | Desafios |
| :---: | :--- | :--- | :---: |
| **1** | **Radar de Termos** | Toque direto no termo pedido na missão | 25 |
| **2** | **Raio-X da Frase Inteira** | Dissecação completa de frases na ordem direta | 25 |
| **3** | **Mestre da Inversão** | Frases invertidas com pista e desdobramento visual para a ordem direta | 25 |
| **4** | **Período Composto** | Classificação de orações coordenadas, subordinadas e conectivos | 25 |
| **5** | **Auditoria de Banca** | Caça ao erro (ou validação de frase correta) + Raio-X hardcore | 30 |

### 2. Treino Rápido (200 questões)
Banco filtrado por **Coordenativas**, **Subordinativas**, **Pronomes**, **Regência/Crase/Concordância** e **Só Pegadinhas**, jogável em 3 formatos:
- **⚡ Desafio Relâmpago:** quiz com 3 vidas, multiplicador de combo e explicação imediata.
- **🔗 Conexão Rápida:** pareamento contra o relógio com filtro antissinônimo (sem ambiguidade).
- **📝 Lacuna de Prova:** frases estilo banca com dica opcional e revisão focada nos erros.

### Recursos extras
- **📌 Cola Rápida pesquisável:** resumo de regras, teste do ISSO, vírgula, `se`/`que`, regência e crase acessível durante o jogo.
- **Priorização inteligente:** o app prioriza automaticamente desafios ainda não resolvidos.
- **Progresso salvo localmente:** XP, níveis desbloqueados, coroas dos chefões e recordes ficam salvos no navegador (`localStorage`).

---

## 🗂️ Estrutura do Projeto

```text
├── index.html            # Interface visual (Tailwind CSS)
├── app.js                # Lógica dos modos de jogo e gerador dinâmico de alternativas
└── data/
    ├── campanha.json     # 130 desafios divididos nos 5 níveis da campanha
    ├── questoes.json     # 200 questões do Treino Rápido
    └── catalogos.json    # Pools de distratores, metadados dos níveis e Cola Rápida

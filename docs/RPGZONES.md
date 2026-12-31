# RPGZONES — poder vindo do equipamento

Versão do Rpgzim sem skills de personagem. O personagem evolui pelo **nível**; o resto do poder vem do **equipamento**.

## Regras

1. **Sem skills.** Não existem Magic Level, Sword, Axe, Club, Distance, Shielding nem Fist. Nada treina: atacar,
   apanhar e conjurar não sobem skill, e morrer não tira skill. Magias exigem só nível (e mana).
2. **Atributos do equipamento** (somados por todas as peças vestidas):
   - **Ataque** — dano das armas corpo a corpo e de distância (equivale a skill = 10 + Ataque).
   - **Bloqueio** — defesa do escudo (equivale a Shielding = 10 + Bloqueio).
   - **Poder mágico** — PM = base da vocação (Sorcerer/Druid 14, Paladin 16, Knight 12) + Poder das peças.
   - **Crítico** — chance de golpe/magia de dano ×1,5 (até 30%). Vida, mana e velocidade continuam como bônus.
3. **Orçamento por nível:** cada peça recebe `máx(5 × nível^0,45; 0,9 × nível)` pontos repartidos pelo papel da peça
   (arma → Ataque e escudo → Bloqueio com peso 1,2; varinha/cajado → Poder com peso 0,7;
   armaduras e joias por vocação). Assim todas as faixas têm peças úteis, e o conjunto do nível rende o mesmo que a
   skill do sistema antigo (≈ 10 + 1,1 × nível).
4. **Qualidade:** Normal (cinza), **Raro** (azul) e **Épico** (roxo).
   - Raro: atributos ×1,3, dano/ataque da arma ×1,12, armadura/defesa ×1,15, 1 bônus extra, preço ×3.
   - Épico: atributos ×1,6, dano/ataque da arma ×1,25, armadura/defesa ×1,3, 2 bônus extras mais fortes, preço ×8.
   - Bônus extras: vida, mana, crítico ou velocidade (fixos por peça).
   - Toda peça que cai de um monstro sorteia a qualidade: 12% Rara e 2,5% Épica (elite/chefe: 35% e 12%).
   - As lojas vendem a versão Normal; Raras e Épicas aparecem para venda de volta quando você tem uma.
5. **Monstros novos:** uma criatura por zona (20) e um chefe de elite no anel 3 de cada braço (Wyrm da Nevasca,
   Rei Escorpião, Hidra do Pântano, Urso Presa-de-Sangue). As criaturas novas soltam equipamento da própria faixa de
   nível (4% por abate); os chefes, 60%, com chance maior de Raro/Épico. Arte gerada por código (`npm run art`).
6. **Forja (v0.2.0):** no ferreiro, uma peça Normal vira Rara com materiais de criaturas da faixa dela e ouro; a Rara vira
   Épica com mais materiais, mais ouro e outra peça Rara, que é fundida. Nunca falha. Receitas em `src/domain/rules/evolve.ts`.
7. **Bestiário (v0.2.0, v0.3.0):** três abas. Criaturas (fraquezas, drops, abates), Itens (onde conseguir cada qualidade, quem vende,
   receita da forja) e Materiais (quem larga, para que serve, o que falta para evoluir o que você usa). Tudo é tocável e
   leva até a criatura ou a loja. Consultas em `src/domain/rules/itemGuide.ts`.
8. **Atalhos (v0.2.0, v0.3.0):** duas opções em Menu > Controles: "Grade" (padrão, em três tamanhos: grande, médio e pequeno) e
   "Arco do polegar".
9. **Troca (v0.3.0):** ao selecionar um personagem dá para atacar, chamar para o grupo ou trocar. Fora do grupo você vê a mochila
   dele, mas só envia itens; no grupo, também escolhe os dele. Tudo ou nada (`src/domain/rules/trade.ts`), a até 8 tiles.
10. Save próprio (banco `rpgzones`, chaves `rpgzones:*`, repositório de nuvem `rpgzones-saves`).

## Fases

| Fase | Conteúdo | Estado |
|---|---|---|
| 0 | Repositório, site e save separados do Rpgzim | feito |
| 1 | Itens com qualidade (Normal/Raro/Épico) e atributos | feito |
| 2 | Fim dos skills: fórmulas usando atributos do equipamento, crítico | feito |
| 3 | Monstros novos por zona, chefes de elite, drops de equipamento por faixa | feito |
| 4 | Equilíbrio por simulação (`tests/tools/zones-progress.test.ts`, comparado ao Rpgzim) | feito: XP/h com equipamento Normal do nível ≈ 105% (nv 8), 91% (nv 25), 80–94% (nv 50), 66–75% (nv 80) do original; Raro e Épico cobrem o resto |

## Código

- `src/data/quality.ts` — orçamento de atributos, variantes Rara/Épica, bônus extras, cores.
- `src/domain/rules/stats.ts` — atributos somados, skill derivada, PM e crítico.
- `src/domain/rules/loot.ts` — `rollLootQuality` (qualidade do drop).
- `src/data/monsters.zones.ts` — criaturas e chefes novos; `scripts/art/monsters.ts` — sprites deles.
- `src/domain/rules/evolve.ts`, `src/game/economy/forgeService.ts`, `src/ui/forge/` — forja.
- `src/domain/rules/bestiary.ts`, `src/ui/bestiary/` — bestiário.
- `src/ui/hud/arcGeometry.ts`, `src/ui/hud/ThumbArc.tsx` — arco do polegar.
- `src/game/ai/hero/` — IA dos heróis, um arquivo por assunto; `docs/AI-EVOLUTION.md` registra cada evolução e os números.

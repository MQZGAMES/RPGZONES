# Relatório de balanceamento (gerado)

Gerado por `tests/tools/balance-report.test.ts` (`npm run art:world`). Usa as fórmulas reais do jogo, o melhor
equipamento Normal (o da loja) que cada vocação pode usar no nível. Os atributos vêm só do equipamento.
É uma estimativa para comparar vocações, não uma simulação de caça.

- **DPS auto**: só o ataque automático. **DPS regen**: auto + magias de alvo limitadas pela regeneração de mana.
- **DPS máx.**: auto + todas as magias de alvo em recarga (bebendo poções de mana).
- **Cura/s** e **cura/mana**: melhor magia de cura disponível. **Recebido/s**: dano médio do monstro de referência após armadura, bloqueio e reduções.
- **Matar**: tempo para matar o monstro de referência com DPS máx. **Morrer**: tempo até morrer apanhando dele sem se curar (descontada a regeneração).

| Nv | Vocação | Monstro | Vida | Mana | Arm. | DPS auto | DPS regen | DPS máx. | Cura/s | Cura/mana | Recebido/s | Matar | Morrer |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Knight | Slime do Musgo | 210 | 70 | 8 | 9.5 | 18.9 | 32.1 | 22.0 | 2.20 | 2.8 | 2.9 s | 168 s |
| 1 | Paladin | Slime do Musgo | 175 | 90 | 8 | 10.3 | 25.1 | 28.1 | 35.8 | 3.58 | 2.8 | 3.3 s | 100 s |
| 1 | Sorcerer | Slime do Musgo | 145 | 175 | 5 | 16.0 | 40.5 | 40.5 | 46.0 | 4.60 | 2.8 | 2.3 s | 64 s |
| 1 | Druid | Slime do Musgo | 145 | 175 | 5 | 9.5 | 27.9 | 27.9 | 57.0 | 5.70 | 2.8 | 3.3 s | 64 s |
| 5 | Knight | Javali Espinhento | 270 | 90 | 13 | 15.0 | 30.9 | 46.9 | 22.5 | 2.25 | 0.0 | 3.1 s | 2700 s |
| 5 | Paladin | Javali Espinhento | 215 | 150 | 13 | 18.5 | 30.6 | 82.0 | 36.5 | 3.65 | 0.0 | 1.8 s | 2150 s |
| 5 | Sorcerer | Javali Espinhento | 177 | 295 | 5 | 12.8 | 58.5 | 58.5 | 46.5 | 4.65 | 2.4 | 2.5 s | 127 s |
| 5 | Druid | Javali Espinhento | 177 | 287 | 5 | 10.7 | 33.7 | 71.1 | 81.3 | 2.90 | 2.4 | 2.1 s | 127 s |
| 10 | Knight | Lobo Cinzento | 370 | 75 | 23 | 25.1 | 44.6 | 92.1 | 26.5 | 2.65 | 0.0 | 2.6 s | 3700 s |
| 10 | Paladin | Lobo Cinzento | 290 | 185 | 23 | 29.0 | 47.8 | 147.8 | 44.5 | 1.78 | 0.0 | 1.6 s | 2900 s |
| 10 | Sorcerer | Lobo Cinzento | 192 | 545 | 9 | 23.6 | 103.3 | 103.3 | 65.8 | 6.58 | 3.8 | 2.3 s | 84 s |
| 10 | Druid | Lobo Cinzento | 192 | 527 | 9 | 17.6 | 50.1 | 97.8 | 114.3 | 4.08 | 3.8 | 2.4 s | 84 s |
| 15 | Knight | Bandido da Estrada | 515 | 100 | 29 | 33.5 | 61.2 | 116.4 | 27.3 | 2.73 | 1.8 | 4.2 s | 5150 s |
| 15 | Paladin | Bandido da Estrada | 410 | 260 | 26 | 37.2 | 64.5 | 196.9 | 46.3 | 1.85 | 4.8 | 2.5 s | 177 s |
| 15 | Sorcerer | Bandido da Estrada | 302 | 775 | 10 | 34.4 | 122.3 | 158.1 | 68.3 | 6.83 | 8.5 | 3.1 s | 46 s |
| 15 | Druid | Bandido da Estrada | 302 | 747 | 10 | 32.0 | 81.5 | 176.3 | 118.8 | 4.24 | 8.5 | 2.8 s | 46 s |
| 20 | Knight | Orc Guerreiro | 630 | 125 | 34 | 40.6 | 81.2 | 138.0 | 27.8 | 2.77 | 5.4 | 5.8 s | 333 s |
| 20 | Paladin | Orc Guerreiro | 460 | 335 | 26 | 37.2 | 71.2 | 209.5 | 48.0 | 1.92 | 14.0 | 3.8 s | 42 s |
| 20 | Sorcerer | Orc Guerreiro | 342 | 1025 | 11 | 48.8 | 137.3 | 253.9 | 77.5 | 7.75 | 15.4 | 3.2 s | 26 s |
| 20 | Druid | Orc Guerreiro | 342 | 987 | 11 | 45.4 | 114.0 | 225.6 | 134.5 | 4.80 | 15.4 | 3.5 s | 26 s |
| 30 | Knight | Xamã Orc | 750 | 175 | 40 | 55.8 | 123.6 | 191.5 | 32.3 | 1.07 | 16.1 | 5.2 s | 65 s |
| 30 | Paladin | Xamã Orc | 550 | 485 | 35 | 51.3 | 106.1 | 296.3 | 53.0 | 2.12 | 16.1 | 3.3 s | 46 s |
| 30 | Sorcerer | Xamã Orc | 532 | 1420 | 16 | 36.3 | 138.3 | 251.2 | 94.3 | 9.43 | 16.1 | 3.9 s | 42 s |
| 30 | Druid | Xamã Orc | 532 | 1362 | 16 | 56.2 | 172.4 | 333.4 | 163.8 | 5.85 | 16.1 | 3.0 s | 42 s |
| 45 | Knight | Lobo Atroz | 1032 | 250 | 50 | 103.6 | 263.6 | 343.6 | 41.5 | 1.38 | 14.8 | 4.4 s | 117 s |
| 45 | Paladin | Lobo Atroz | 748 | 710 | 44 | 96.8 | 203.1 | 481.8 | 61.3 | 2.45 | 33.7 | 3.1 s | 26 s |
| 45 | Sorcerer | Lobo Atroz | 731 | 2076 | 21 | 111.8 | 380.9 | 591.4 | 138.8 | 13.88 | 32.4 | 2.6 s | 27 s |
| 45 | Druid | Lobo Atroz | 731 | 1988 | 21 | 86.7 | 263.5 | 443.7 | 240.0 | 8.57 | 32.4 | 3.4 s | 27 s |
| 60 | Knight | Escorpião Rubro | 1340 | 325 | 63 | 174.8 | 496.9 | 561.4 | 51.0 | 1.70 | 46.2 | 4.1 s | 35 s |
| 60 | Paladin | Escorpião Rubro | 968 | 935 | 56 | 163.1 | 382.9 | 831.2 | 71.0 | 2.84 | 46.2 | 2.8 s | 25 s |
| 60 | Sorcerer | Escorpião Rubro | 966 | 2825 | 25 | 41.3 | 332.1 | 490.4 | 176.3 | 17.63 | 46.2 | 4.7 s | 24 s |
| 60 | Druid | Escorpião Rubro | 966 | 2707 | 25 | 128.0 | 574.3 | 909.0 | 305.0 | 10.89 | 46.2 | 2.5 s | 24 s |
| 80 | Knight | Cavaleiro da Morte | 1836 | 425 | 88 | 360.6 | 1104.5 | 1104.5 | 63.5 | 2.12 | 60.8 | 4.9 s | 36 s |
| 80 | Paladin | Cavaleiro da Morte | 1334 | 1235 | 79 | 332.8 | 929.1 | 1843.5 | 82.8 | 3.31 | 130.4 | 2.9 s | 11 s |
| 80 | Sorcerer | Cavaleiro da Morte | 1396 | 4133 | 36 | 252.4 | 1116.7 | 1396.5 | 234.8 | 23.48 | 87.3 | 3.8 s | 18 s |
| 80 | Druid | Cavaleiro da Morte | 1396 | 3975 | 36 | 211.3 | 834.6 | 1146.2 | 406.0 | 14.50 | 87.3 | 4.7 s | 18 s |

## Equipamento considerado

| Nv | Vocação | Itens |
|---|---|---|
| 1 | Knight | Machadinha, Elmo de Ferro, Amuleto Arcano, Armadura de Couro, Calças de Couro, Anel do Vigor, Botas de Couro, Escudo de Madeira |
| 1 | Paladin | Arco de Caça, Elmo de Ferro, Amuleto Arcano, Armadura de Couro, Calças de Couro, Anel do Vigor, Botas de Couro |
| 1 | Sorcerer | Varinha de Brasa, Chapéu de Mago, Amuleto Arcano, Manto do Aprendiz, Calças de Couro, Anel do Vigor, Botas de Couro, Grimório do Aprendiz |
| 1 | Druid | Cajado do Broto, Chapéu de Mago, Amuleto Arcano, Manto do Aprendiz, Calças de Couro, Anel do Vigor, Botas de Couro, Grimório do Aprendiz |
| 5 | Knight | Espada de Ferro, Elmo de Ferro, Amuleto Arcano, Cota de Malha, Calças de Malha, Anel do Vigor, Botas Ligeiras, Escudo de Ferro |
| 5 | Paladin | Arco Composto, Elmo de Ferro, Amuleto Arcano, Cota de Malha, Calças de Malha, Anel do Vigor, Botas Ligeiras |
| 5 | Sorcerer | Varinha de Brasa, Chapéu de Mago, Amuleto Arcano, Manto do Aprendiz, Calças de Couro, Anel do Vigor, Botas Ligeiras, Grimório do Aprendiz |
| 5 | Druid | Cajado do Broto, Chapéu de Mago, Amuleto Arcano, Manto do Aprendiz, Calças de Couro, Anel do Vigor, Botas Ligeiras, Grimório do Aprendiz |
| 10 | Knight | Martelo de Guerra, Elmo de Aço, Amuleto Guardião, Cota de Escamas, Calças de Placas, Anel da Força, Botas de Aço, Escudo de Aço |
| 10 | Paladin | Arco Élfico, Elmo de Aço, Amuleto Guardião, Cota de Escamas, Calças de Placas, Anel da Força, Botas de Aço |
| 10 | Sorcerer | Varinha da Tempestade, Capuz do Feiticeiro, Amuleto Arcano, Manto Místico, Calças de Seda, Anel da Sabedoria, Botas Ligeiras, Tomo do Adepto |
| 10 | Druid | Cajado Gélido, Capuz do Feiticeiro, Amuleto Arcano, Manto Místico, Calças de Seda, Anel da Sabedoria, Botas Ligeiras, Tomo do Adepto |
| 15 | Knight | Estrela da Manhã, Elmo Real, Amuleto Guardião, Armadura de Placas, Calças de Placas, Anel da Vida, Botas de Aço, Escudo Torre |
| 15 | Paladin | Arco Real, Elmo Real, Amuleto Guardião, Gibão do Patrulheiro, Calças de Placas, Anel da Vida, Botas de Aço |
| 15 | Sorcerer | Varinha do Inferno, Capuz do Feiticeiro, Amuleto do Arquimago, Manto Místico, Calças de Seda, Anel da Vida, Botas do Vento, Tomo do Adepto |
| 15 | Druid | Cajado de Espinheiro, Capuz do Feiticeiro, Amuleto do Arquimago, Manto Místico, Calças de Seda, Anel da Vida, Botas do Vento, Tomo do Adepto |
| 20 | Knight | Lâmina do Dragão, Elmo Real, Amuleto Guardião, Armadura Real, Calças Reais, Anel da Vida, Botas de Aço, Escudo Torre |
| 20 | Paladin | Arco Real, Elmo Real, Amuleto Guardião, Gibão do Patrulheiro, Calças de Placas, Anel da Vida, Botas de Aço |
| 20 | Sorcerer | Varinha do Vazio, Capuz do Feiticeiro, Amuleto do Arquimago, Manto do Arquimago, Calças de Seda, Anel da Vida, Botas do Vento, Códice do Arquimago |
| 20 | Druid | Cajado da Geleira, Capuz do Feiticeiro, Amuleto do Arquimago, Manto do Arquimago, Calças de Seda, Anel da Vida, Botas do Vento, Códice do Arquimago |
| 30 | Knight | Espada de Obsidiana, Elmo de Obsidiana, Amuleto Guardião (Obsidiana), Armadura de Obsidiana, Calças de Obsidiana, Anel da Força (Obsidiana), Botas de Obsidiana, Escudo de Obsidiana |
| 30 | Paladin | Arco de Obsidiana, Elmo de Obsidiana, Amuleto Guardião (Obsidiana), Gibão de Obsidiana, Calças de Obsidiana, Anel da Força (Obsidiana), Botas de Obsidiana |
| 30 | Sorcerer | Varinha de Obsidiana, Capuz de Obsidiana, Amuleto Arcano (Obsidiana), Manto de Obsidiana, Calças Encantadas de Obsidiana, Anel da Sabedoria (Obsidiana), Botas de Obsidiana, Grimório de Obsidiana |
| 30 | Druid | Cajado de Obsidiana, Capuz de Obsidiana, Amuleto Arcano (Obsidiana), Manto de Obsidiana, Calças Encantadas de Obsidiana, Anel da Sabedoria (Obsidiana), Botas de Obsidiana, Grimório de Obsidiana |
| 45 | Knight | Espada de Adamante, Elmo de Adamante, Amuleto Guardião (Adamante), Armadura de Adamante, Calças de Adamante, Anel da Força (Adamante), Botas de Adamante, Escudo de Adamante |
| 45 | Paladin | Arco de Adamante, Elmo de Adamante, Amuleto Guardião (Adamante), Gibão de Adamante, Calças de Adamante, Anel da Força (Adamante), Botas de Adamante |
| 45 | Sorcerer | Varinha de Adamante, Capuz de Adamante, Amuleto Arcano (Adamante), Manto de Adamante, Calças Encantadas de Adamante, Anel da Sabedoria (Adamante), Botas de Adamante, Grimório de Adamante |
| 45 | Druid | Cajado de Adamante, Capuz de Adamante, Amuleto Arcano (Adamante), Manto de Adamante, Calças Encantadas de Adamante, Anel da Sabedoria (Adamante), Botas de Adamante, Grimório de Adamante |
| 60 | Knight | Espada de Cristal, Elmo de Cristal, Amuleto Guardião (Cristal), Armadura de Cristal, Calças de Cristal, Anel da Força (Cristal), Botas de Orichalco, Escudo de Cristal |
| 60 | Paladin | Arco de Cristal, Elmo de Cristal, Amuleto Guardião (Cristal), Gibão de Cristal, Calças de Cristal, Anel da Força (Cristal), Botas de Orichalco |
| 60 | Sorcerer | Varinha de Cristal, Capuz de Cristal, Amuleto Arcano (Cristal), Manto de Cristal, Calças Encantadas de Cristal, Anel da Sabedoria (Cristal), Botas de Orichalco, Grimório de Cristal |
| 60 | Druid | Cajado de Cristal, Capuz de Cristal, Amuleto Arcano (Cristal), Manto de Cristal, Calças Encantadas de Cristal, Anel da Sabedoria (Cristal), Botas de Orichalco, Grimório de Cristal |
| 80 | Knight | Espada de Estrela Cadente, Elmo de Estrela Cadente, Amuleto Guardião (Estrela Cadente), Armadura de Estrela Cadente, Calças de Estrela Cadente, Anel da Força (Estrela Cadente), Botas de Estrela Cadente, Escudo de Estrela Cadente |
| 80 | Paladin | Arco de Estrela Cadente, Elmo de Estrela Cadente, Amuleto Guardião (Estrela Cadente), Gibão de Estrela Cadente, Calças de Estrela Cadente, Anel da Força (Estrela Cadente), Botas de Estrela Cadente |
| 80 | Sorcerer | Varinha de Estrela Cadente, Capuz de Estrela Cadente, Amuleto Arcano (Estrela Cadente), Manto de Estrela Cadente, Calças Encantadas de Estrela Cadente, Anel da Sabedoria (Estrela Cadente), Botas de Estrela Cadente, Grimório de Estrela Cadente |
| 80 | Druid | Cajado de Estrela Cadente, Capuz de Estrela Cadente, Amuleto Arcano (Estrela Cadente), Manto de Estrela Cadente, Calças Encantadas de Estrela Cadente, Anel da Sabedoria (Estrela Cadente), Botas de Estrela Cadente, Grimório de Estrela Cadente |

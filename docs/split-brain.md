# Können sich die Browser über das Spiel uneinig werden?

Stand: 26.12.2026, Commit `ab8a4ca`. Untersucht am Code in `src/session.ts` und mit simulierten Leitungen.

**Kurz:** Zu zweit nicht. In Teams können Teile der Gruppe für eine Weile verschiedene Partien spielen („Split Brain“). Sobald sich alle wieder sehen, gilt für alle dasselbe Brett.

## Warum es meistens nicht passiert

- **Die Grenze von 2 s misst Stille, nicht Verzögerung.** Jeder Browser meldet sich alle 0,5 s. Eine gleichmäßig langsame Leitung löst deshalb keine Pause aus, auch nicht bei genau 2 s oder mehr.
- **Ein Spielzug braucht die Meldungen aller Spieler.** Wer dieselben Meldungen hat, berechnet dasselbe Brett.
- **Ein Start braucht Einigkeit.** Er ist nur möglich, wenn alle Beteiligten denselben Schlüssel melden. Der Schlüssel nennt alle Spieler und das Brett, und jede Pause macht ihn ungültig.

Zu zweit enthält jeder Schlüssel beide Spieler, also kann niemand allein weiterspielen. Schwankt die Verzögerung um 2 s, pausiert das Spiel nur immer wieder.

## Zwei Fälle in Teams

**1. Ein Spieler fällt raus und war schon weiter.** Er hat die Meldungen der anderen für die nächsten Spielzüge, sie haben seine aber noch nicht. Er kann bis zu etwa 2 s voraus sein, bei 200 ms also mehrere Spielzüge. Drücken die anderen „Ready“, spielen sie diese Spielzüge ohne ihn neu, eventuell mit anderem Ausgang.

**2. Die Gruppe zerfällt in zwei Teile.** Hat jeder Teil beide Farben und drücken in jedem Teil alle „Ready“, laufen zwei Partien getrennt weiter. Ein einzelner Spieler mit schlechter Leitung reicht dafür nicht.

## Was dann gilt

Sehen sich alle wieder, pausiert das Spiel, und das Brett mit den meisten Spielzügen gilt für alle. Bei gleich vielen entscheidet die Prüfsumme des Bretts, also praktisch der Zufall. Die Spielzüge der anderen Seite gehen verloren. Das kann auch ein Sieg sein, den nur ein Teil gesehen hat.

## Entscheidung: So lassen

Erwogen wurde, dass nur weiterspielen darf, wer mehr als die Hälfte der bisherigen Spieler beisammen hat. Das würde Fall 2 ausschließen, Fall 1 aber nicht. Bei zwei gegen zwei müsste man außerdem warten, sobald zwei Spieler fehlen.

Der Nutzer hat die Regel am 26.12.2026 abgelehnt. xChess ist ein Spaßspiel, da ist einfaches Weiterspielen wichtiger.

## Was simuliert wurde

Alle Läufe nutzten 200 ms pro Spielzug und liefen im simulierten Netz, nicht über echte Leitungen.

| Leitung | Teilnehmer | Ergebnis |
| --- | --- | --- |
| Konstant 1,99 s, 2 s, 2,01 s und 3 s zu einem Spieler | 1 gegen 1, 2 gegen 2 | Das Spiel läuft etwa halb so schnell weiter, alle Bretter gleich |
| Wechselnd zwischen 0,05 und 2,7 s, je 40 Partien | 1 gegen 1, 2 gegen 2 | Viele Pausen, alle Bretter gleich |
| Ein Spieler sendet mit 1,9 s Verzögerung und verliert dann die Verbindung | 2 gegen 2 | Fall 1: Er war 8 Spielzüge voraus, nach der Rückkehr wieder ein Brett |
| Trennung in zwei Teile, beide spielen weiter | 2 gegen 2 | Fall 2: Nach der Rückkehr wieder ein Brett |

Der letzte Fall ist dauerhaft als Test in `src/session.test.ts` enthalten („a split group that plays on in both parts agrees on one board again“). Die übrigen Läufe waren einmalige Versuche.

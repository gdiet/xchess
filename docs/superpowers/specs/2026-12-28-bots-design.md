# Bots für xchess: Entwurf

Ein Bot spielt eine Farbe allein, gegen Menschen oder gegen einen anderen Bot. Dieselben Bots laufen auf einer Bot-Seite im Browser und in einer Arena ohne Netz, die sie bewertet.

## Ziel

Verschiedene Bot-Ansätze lassen sich leicht ausprobieren, einstellen und vergleichen.

**Vorgaben des Nutzers**

- Der Bot läuft im Browser, eventuell unter einer eigenen Adresse.
- Neue Bots sind leicht einzufügen und über benannte Zahlen einstellbar.
- Ein Bot spielt eine Farbe allein, egal wer die andere spielt.
- Bot gegen Bot geht auch ohne Browser, als Grundlage für Wertung und Training.
- Entwickelt wird zunächst in einem Branch.

**Nicht dabei:** automatisches Training, ein Knopf „Gegen Bot spielen“ in der Spielseite und Bots, die sich mit Menschen eine Farbe teilen. Regeln und Nachrichten zwischen den Browsern bleiben unverändert.

## Wege

| Weg | Vorteil | Nachteil |
| --- | --- | --- |
| **A: Bot-Seite plus Arena** | Dieselben Bots zum Spielen und zum Bewerten, das Spiel bleibt fast unverändert | Braucht ein zweites Fenster oder Gerät |
| **B: Bot in der Spielseite** | Geht allein auf dem Handy | Größerer Eingriff in die Spielseite |
| **C: Nur eine Bot-Seite** | Am wenigsten Code | Bot gegen Bot nur in Echtzeit, zu langsam für Training |

**Entschieden: Weg A.** B kann später auf denselben Bots aufbauen.

Alles Weitere sind Vorschläge.

## Was ein Bot ist

Ein Bot ist eine Datei in `src/bots/` und ein Eintrag in der Liste der Bots. Bot-Seite und Arena finden ihn dann über seinen Namen.

```ts
export interface Bot<P extends Record<string, number>> {
  /** Benannte Zahlen mit ihren Standardwerten. */
  readonly params: P
  /** Wird einmal pro Partie aufgerufen. Der Bot kann sich zwischen den Aufrufen etwas merken. */
  create(game: { color: Color, settings: Settings, params: P, random: () => number }): (view: View) => Wish[]
}
/** Ein gewünschter Plan, null löscht den Plan der Figur. */
export interface Wish { readonly piece: string, readonly to: Square | null }
```

- **Sicht:** Der Bot sieht das Brett, das Einfrieren aller Figuren und die eigenen Pläne. Gegnerische Pläne fehlen, auch solche, die blockiert stehen geblieben sind.
- **Wünsche:** Der Bot nennt seine Pläne nach Wichtigkeit, den wichtigsten zuerst. Eine leere Liste heißt: Es ist alles geplant.
- **Zufall:** Er kommt nur aus `random`. So lässt sich jede Arena-Partie mit derselben Startzahl genau wiederholen.
- **Namen:** Bots und Zahlen heißen englisch, wie der übrige Code und die Seite, zum Beispiel `greedy` und `attack`.

## Tempo

Vor „Ready“ plant ein Bot alles, was er will, ohne Wartezeit: vor dem Start, nach einer Pause und in jedem langen Spielzug. Menschen können sich dafür ebenfalls beliebig viel Zeit nehmen.

In laufenden kurzen Spielzügen gilt eine Grenze. Bei 200 ms je Spielzug könnte ein Bot ständig alle Figuren neu planen. Deshalb hat jeder Bot die Zahl `reactionMs`, voreingestellt auf 800.

1. Der Bot schaut auf das Brett und wählt einen Plan.
2. Dieser Plan gilt erst nach `reactionMs`.
3. Danach schaut er wieder hin. Hat sich das Brett nicht verändert, folgt sein nächster Wunsch.

Er macht also höchstens eine Änderung je 800 ms, und zwar auf einem 800 ms alten Stand, ähnlich wie ein Mensch. Bei `reactionMs=0` gelten alle Wünsche sofort. Dieser Ablauf ist gemeinsamer Code, kein Bot muss sich darum kümmern.

Die Grenze gilt für neue Pläne, nicht für Züge. Pläne, die schon stehen, werden alle ausgeführt, sobald sie möglich sind. Bei 200 ms je Spielzug setzt der Bot einen Plan in etwa jedem vierten Spielzug.

Wird auf der Bot-Seite angehalten, steht auch die Uhr des Bots, und er plant nicht weiter. Schrittweise gespielt verhält er sich deshalb wie im laufenden Spiel.

In langen Spielzügen drückt der Bot „Ready“, sobald er für das aktuelle Brett keine Wünsche mehr hat.

## Bot-Seite

`bot.html?bot=greedy&attack=2&color=black#<Partie>`

- **Beitreten:** Die Seite tritt der Partie wie ein normaler Mitspieler bei. Ohne `color` wartet der Bot, bis eine Farbe besetzt ist, und nimmt die andere. Eine schon besetzte Farbe nimmt er nicht.
- **Spielen:** In der Pause plant der Bot alles und drückt dann von selbst „Ready“, außer jemand hat ihn auf seiner Seite angehalten. Pausiert ein Mensch auf der Spielseite, geht es also weiter, sobald er selbst bereit ist.
- **Steuern:** Wer auf der Bot-Seite zuschaut, hat drei Knöpfe: Pause, einen Spielzug weiter und weiter. Sie halten das Spiel für alle an, auch bei langen Spielzügen. Weiter geht es erst, wenn auch die übrigen Spieler bereit sind. Bei Bot gegen Bot genügt es, eine der beiden Seiten zu bedienen.
- **Anzeige:** Brett mit den Plänen des Bots, Name, Zahlen, Status und Verbindung. Ziehen kann man dort nicht.
- **Ohne Partie in der Adresse:** Ein kleines Formular fragt nach Link, Bot, Farbe und Zahlen und öffnet die passende Adresse.
- **Falsche Angaben:** Bei einem unbekannten Bot oder einer unbekannten Zahl erscheint ein Hinweis, und der Bot tritt nicht bei.
- **Bot gegen Bot:** Partie wie gewohnt anlegen, zuschauen und zwei Bot-Seiten mit Weiß und Schwarz öffnen.

Browser bremsen Seiten im Hintergrund. Die Bot-Seite sollte deshalb sichtbar bleiben, und auf einem einzelnen Handy geht es nicht.

## Arena

```
npm run arena -- greedy:attack=2 greedy:attack=1 random --games 1000
```

- Jeder Bot spielt gegen jeden, die Farben wechseln nach jeder Partie.
- Das Ergebnis ist eine Tabelle mit Siegen, Unentschieden, abgebrochenen Partien und der Siegquote samt Unsicherheit. Bei zu wenigen Partien sieht man so, dass ein Unterschied Zufall sein kann.
- Eine Partie wird nach 5000 Spielzügen abgebrochen und zählt wie ein Unentschieden.
- Zeiten, Anzahl der Partien und Startzahl sind einstellbar. Voreingestellt ist das schnelle Spiel: 200 ms, 25 Spielzüge Einfrieren, 200 ms Planungsschluss.
- Reaktionszeit und Planungsschluss gelten auf einer simulierten Uhr genauso wie im Browser. Netzverzögerung und Rechenzeit der Bots zählen nicht.

Eine Partie zwischen zwei Zufallsbots dauerte in einer Messung etwa 1 bis 2 ms. Klügere Bots brauchen länger.

## Die ersten Bots

- **`random`** plant zufällige Züge und dient als Messlatte.
- **`greedy`** bewertet jeden möglichen Zug einzeln und nimmt den besten. Seine Zahlen: `attack` für geschlagene Figuren, `defense` für die Gefahr auf dem Zielfeld und für bedrohte eigene Figuren, `advance` für das Vorrücken, `noise` für etwas Zufall, damit nicht jede Partie gleich verläuft. Der König zählt weit mehr als alles andere.

## Aufbau und Tests

- **Neu:** `src/bots/` mit Bots und gemeinsamem Ablauf, `bot.html` mit eigenem Einstieg und die Arena. Neue Bibliotheken sind nicht vorgesehen.
- **Weiterverwendet:** Regeln, Spielablauf, Verbindung und Brett. Der Spielablauf bekommt eine Pause, die auch bei langen Spielzügen geht. Aus `src/main.ts` wandert höchstens gemeinsam Genutztes in eine eigene Datei.
- **Automatisch getestet:** Sicht ohne gegnerische Pläne, Tempo, „Ready“, Pause und Einzelschritt, gleiche Arena-Partie bei gleicher Startzahl und gleiches Verhalten in Arena und Spielablauf.

Fertig ist diese Stufe, wenn `greedy` mindestens 90 % von 1000 Arena-Partien gegen `random` gewinnt und zwei Bot-Seiten eine Partie bis zum Ende spielen.

## Reihenfolge

1. Gemeinsamer Ablauf, `random` und Arena
2. `greedy`
3. Bot-Seite

**Ausprobieren:** Solange der Code nur im Branch liegt, läuft die Bot-Seite lokal mit `npm run dev`. Unter gdiet.github.io erscheint sie erst nach dem Übernehmen in `webrtc`.

**Später möglich:** Training, das die Zahlen automatisch einstellt, vorausrechnende Bots und der Knopf „Gegen Bot spielen“.

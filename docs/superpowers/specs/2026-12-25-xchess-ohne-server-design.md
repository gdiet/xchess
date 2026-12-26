# xchess ohne Server: Entwurf

xchess wird ein Schachspiel ohne abwechselndes Ziehen, das direkt zwischen den Browsern läuft. Alle Browser berechnen aus denselben Plänen dasselbe Ergebnis, und für alle gilt derselbe Planungsschluss. So braucht es keinen Spielserver, und eine langsamere Leitung ist möglichst kein Nachteil.

Der Entwurf ist durchgesehen, gebaut sind das Spiel zu zweit und das Spiel mit bis zu zehn Teilnehmern.

## Entschieden

**Verbindung und Teilnehmer**

- Das Spiel kommt ohne eigenen Server aus.
- Beide Seiten haben möglichst gleiche Chancen, auch bei verschieden schnellen Leitungen.
- Man lädt per Link ein.
- Jede Farbe kann beliebig viele Spieler haben, zum Beispiel fünf gegen fünf. Dazu kommen beliebig viele Beobachter, die nur zuschauen.
- Fehlt eine Farbe ganz, pausiert das Spiel, notfalls unbegrenzt. Einen Sieg durch Abwesenheit gibt es nicht.

**Spielzüge**

- Das Spiel läuft in Spielzügen fester Dauer. 200 ms fühlen sich wie Echtzeit an, 20 s wie echte Runden.
- Die Planung endet eine feste Zeit vor dem Spielzug, zum Beispiel 200 ms. Spätere Pläne gelten für den nächsten Spielzug.
- Pro Spielzug darf jede Seite beliebig viele nicht eingefrorene Figuren ziehen.
- Nach dem Ziehen frieren alle Figuren gleich lang ein, gezählt in Spielzügen.
- Spielzugdauer, Einfrierdauer und Planungsschluss werden beim Anlegen eingestellt und bleiben danach fest. Eine automatische Anpassung gibt es vorerst nicht.
- Bei langen Spielzügen gibt es einen Fertig-Knopf. Sind alle fertig, wird der Spielzug früher ausgeführt. Mit demselben Knopf startet jedes Spiel, auch eines mit kurzen Spielzügen: Es beginnt, wenn alle Spieler einmal gedrückt haben.
- Dauert ein Spielzug weniger als etwa 5 s, wird der Fertig-Knopf während des Spiels zum Pause-Knopf.

**Sieg und Brett**

- Wer den König schlägt, gewinnt. Werden in einem Spielzug beide Könige geschlagen, ist das Spiel unentschieden, egal in welcher Reihenfolge.
- Zuerst kommt nur das Standardbrett, das große später.
- Rochade und en passant gibt es nicht. Bauern verwandeln sich immer in eine Dame.

**Pläne und Konflikte**

- Jede Farbe hat einen gemeinsamen Plan, den das Team sieht und ändern kann. Die letzte Änderung vor Planungsschluss zählt.
- Die Figuren jeder Farbe sind fest nummeriert, auf dem Standardbrett von 1 bis 16.
- Im ersten Spielzug ziehen Weiß 1, Schwarz 1, Weiß 2, Schwarz 2 und so weiter. Im zweiten beginnt Schwarz, danach wechselt es immer ab.
- Blockierte Figuren kommen in weiteren Durchläufen erneut dran, bis sich keine mehr bewegen kann.
- Ein blockierter Plan bleibt für die nächsten Spielzüge stehen. Er verfällt, wenn seine Figur geschlagen wird.

**Handy**

- Das Spiel läuft auf dem Handy so gut wie am Computer. Dort füllt das Brett den Bildschirm, am Computer muss es das nicht.

## Was aus den Regeln folgt

- **Decken:** Figur 1 plant auf das Feld der eigenen Figur 2. Wird Figur 2 geschlagen, schlägt Figur 1 im selben Spielzug zurück, sofern sie nicht eingefroren ist.
- **Nachrücken:** Zieht Figur 2 dagegen selbst weg, rückt Figur 1 sofort auf das freie Feld nach. Das ist so gewollt. Wer nur decken wollte, muss den Plan vorher löschen.
- **Kein Platztausch:** Zwei eigene Figuren, die direkt die Felder tauschen wollen, blockieren sich gegenseitig.

## Weitere Regeln

Diese Punkte sind angenommen. „2022“ meint den Stand in `main`, „2025“ den letzten Scala-Stand `scala3_clean_again`.

- **Spielende:** Der Spielzug wird immer mit allen Durchläufen zu Ende ausgewertet, auch wenn schon ein König gefallen ist. Danach steht das Ergebnis fest, und das Spiel ist vorbei. Eine Figur, die vor ihrem eigenen Zug geschlagen wird, zieht nicht mehr. Greifen sich also die Könige gegenseitig an, gewinnt der, der zuerst dran ist. Dieser Sonderfall ist entschieden.
- **Sonderregeln:** Der König darf auf bedrohte Felder ziehen, wie in beiden Ständen.
- **Gegner im Weg:** Steht auf dem Weg von Dame, Turm oder Läufer eine gegnerische Figur, wird diese geschlagen. So war es 2025, 2022 fiel der Zug aus.
- **Eigene Figur im Weg:** Der Plan gilt als blockiert und bleibt stehen.
- **Bauern:** Schräg ziehen sie nur, wenn dort ein Gegner steht, geradeaus nur auf freie Felder. Sonst wartet auch ihr Plan.
- **Planen:** Annehmen lässt sich nur, was zur Gangart der Figur passt. Figuren im Weg spielen beim Planen keine Rolle: Ein Läufer kann vier Felder weit planen, auch wenn schon auf dem ersten eine Figur steht. Eingefrorene Figuren kann man vorausplanen. Ein neuer Plan für dieselbe Figur ersetzt den alten.
- **Nummern:** 1 bis 8 ist die Grundreihe von a nach h, 9 bis 16 sind die Bauern von a nach h. So tragen gleiche Figuren auf beiden Seiten dieselbe Nummer.
- **Einfrierdauer:** Bei Einfrierdauer 25 setzt eine Figur nach ihrem Zug 25 ganze Spielzüge aus, bei 200 ms also 5 s. Bei 0 friert sie nicht ein und kann in jedem Spielzug ziehen.
- **Voreinstellungen:** Schnell mit 200 ms und 25 Spielzügen, langsam mit 20 s und 1 Spielzug. Der Planungsschluss liegt bei beiden 200 ms vor dem Spielzug. Alle drei Werte sind beim Anlegen frei änderbar. Ein Spielzug darf bis zu einer Woche dauern, dann bestimmt meist der Fertig-Knopf das Tempo.
- **Start:** Der Knopf zählt, sobald beide Farben besetzt sind. Kommt vor dem Start noch ein Spieler dazu, muss auch er drücken.
- **Pause-Knopf:** Jeder Spieler kann pausieren. Die Pause gilt für alle ab demselben Spielzug. Weiter geht es wie beim Start, wenn alle „Fertig“ gedrückt haben. Auch wenn während des Spiels ein Spieler dazukommt oder zurückkehrt, pausiert das Spiel. Beobachter kommen und gehen, ohne es aufzuhalten.
- **Sichtbarkeit:** Gegner sehen Pläne nicht, nur ausgeführte Züge. Beobachter sehen die Pläne beider Seiten und können sie jederzeit aus- und einblenden.
- **Fertig-Knopf:** Jeder Spieler meldet sich einzeln fertig, Beobachter zählen nicht. Ändert ein Team danach seinen Plan, muss es neu bestätigen.

## Oberfläche

Die Bedienung ist abgestimmt. Texte und Darstellung im Einzelnen sind Vorschläge.

1. **Anlegen:** Farbe und Voreinstellung wählen oder Zeiten eintragen, dann den Link verschicken. Ab Stufe 2 wählt man die Farbe nicht mehr hier, sondern erst beim Beitreten.
2. **Beitreten:** Link öffnen. In Stufe 1 bekommt man die freie Farbe, später wählt man Weiß, Schwarz oder Zuschauen.
3. **Spielen:** Figur mit Finger oder Maus auf das Zielfeld ziehen, wie 2022. Zieht man sie auf ihr eigenes Feld zurück, wird der Plan gelöscht.

- Pläne erscheinen als Pfeile. Eingefrorene Figuren tragen eine Schneeflocke, die beim Auftauen schrumpft, wie 2022.
- Die eigene Farbe steht immer unten.
- Auf dem Handy nutzt das Brett die volle Breite mit einem schmalen Rand. Querformat wird auch unterstützt, notfalls erst später. Status und Knöpfe stehen klein darüber und darunter, und die Seite scrollt beim Ziehen nicht mit.
- Die Texte bleiben englisch, wie auf den bisherigen Seiten.

## Wege für die Technik

Die Browser müssen sich einig sein, welche Pläne in welchem Spielzug zählen. Dafür kommen drei Wege infrage.

| Weg | Vorteil | Nachteil |
| --- | --- | --- |
| **A: Alle warten auf alle** | Kein Browser hat eine Sonderrolle | Ein Spieler mit schlechtem Netz hält alle auf |
| **B: Ein Browser führt die Liste, alle rechnen selbst** | Läuft weiter, wenn einer von mehreren fehlt | Fällt dieser Browser aus, muss ein anderer übernehmen |
| **C: Ein Browser rechnet für alle** | Ähnelt am meisten dem Server von 2022 | Alle hängen von einem ab, der auch falsch rechnen könnte |

**Entschieden: Weg A.** Er ist am einfachsten zu bauen. Weil das Spiel bei jedem Verbindungsverlust pausiert, hält niemand die anderen lange auf.

So läuft ein Spielzug ab, hier mit 200 ms Planungsschluss:

1. Alle Browser gleichen ihre Spieluhr ab.
2. 200 ms vor dem Spielzug ist Planungsschluss. Jeder Spieler schickt seine Änderungen an alle, notfalls eine leere Meldung.
3. Der Spielzug wird ausgeführt, sobald seine Zeit gekommen ist und alle Meldungen da sind. Fehlt eine, verschiebt er sich für alle.
4. Jeder Browser berechnet das Ergebnis selbst. Eine Prüfsumme zeigt, ob alle dasselbe Brett haben.

Die Meldungen nennen auch den Zeitpunkt des Spielzugs, und der späteste gilt. So sehen alle das Ergebnis ungefähr gleichzeitig, und niemand hat durch eine schnellere Leitung einen Vorteil.

**Grundlage:** Die Verbindung mit Trystero aus dem Branch `webrtc` bleibt. Die Browser finden sich über öffentliche Relays, danach reden sie direkt miteinander. Die Seite selbst ist eine statische Seite, zum Beispiel auf GitHub Pages.

## Schlechte Verbindung und Ausfälle

xchess ist ein Spaßspiel, deshalb bleiben die Regeln einfach: kurz warten, dann pausieren. Entschieden sind die Pause bei jedem Verbindungsverlust und ihre unbegrenzte Dauer.

| Was passiert | Was gilt |
| --- | --- |
| **Langsame Leitung** | Der eingestellte Planungsschluss gleicht sie aus. Reicht er nicht, wartet das Spiel in jedem Spielzug kurz für alle. Es bleibt also fair, ruckelt aber. Dann legt man ein neues Spiel mit größerem Planungsschluss an. |
| **Aussetzer** | Fehlt die Meldung eines Spielers, wartet das Spiel für alle. Nach 2 s gilt die Verbindung als verloren, und das Spiel pausiert. |
| **Ein Spieler ist weg, sein Team noch da** | Auch dann pausiert das Spiel. Die Übrigen können mit „Fertig“ ohne ihn weiterspielen, der gemeinsame Plan bleibt stehen. |
| **Eine ganze Farbe ist weg** | Das Spiel pausiert, notfalls unbegrenzt. Niemand gewinnt dadurch. |
| **Jemand kommt zurück** | Er öffnet denselben Link und spielt mit seiner Farbe weiter. Eine freie Farbe kann auch jemand Neues übernehmen. |

In der Pause steht die Spieluhr, Planen bleibt möglich. Sind beide Farben wieder da, geht es weiter, wenn alle „Fertig“ gedrückt haben.

**Lange Pausen:** Jeder Browser speichert nach jedem Spielzug den Stand. Das Spiel lässt sich also auch fortsetzen, wenn alle Browser geschlossen waren. Es genügt, dass einer den Stand noch hat, sonst ist die Partie verloren. Das kann passieren, wenn alle privat surfen oder ihre Browserdaten löschen. Auch Safari löscht solche Daten, wenn man die Seite länger nicht besucht.

**Verschiedene Stände:** Bricht die Verbindung mitten in einem Spielzug ab, kann ein Browser einen Spielzug weiter sein als der andere. Treffen Browser mit verschiedenen Ständen wieder zusammen, gilt immer der mit den meisten Spielzügen. Wann das in Teams vorkommt, steht in [split-brain.md](../../split-brain.md).

**Lange Spielzüge:** Ohne Server kommt ein Plan nur an, wenn beide Browser gleichzeitig offen sind. Auch bei Spielzügen von Tagen müssen sich die Spieler also zwischendurch online treffen. Sonst pausiert das Spiel.

## Technik und Lizenzen

Entschieden sind TypeScript und die Veröffentlichung auf GitHub Pages über GitHub Actions. Als Figuren kommt zuerst der Satz Celtic zum Einsatz. Der Rest ist ein Vorschlag.

- **Sprache:** TypeScript.
- **Bibliotheken:** Im Spiel nur Trystero, kein UI-Framework. Vite und Vitest dienen nur zum Bauen und Testen.
- **Veröffentlichung:** Eine statische Seite auf GitHub Pages, die bei jeder Änderung automatisch gebaut wird.
- **Code:** MIT-Lizenz, wie schon auf der Seite von 2022 angegeben.
- **Figuren:** Der Satz Celtic von Maurizio Monge, MIT-Lizenz. Lizenztext und Namensnennung werden mitgeliefert. Ein anderer Satz lässt sich später einsetzen.

## Ausbaustufen

**Stufe 1: eins gegen eins**

- Spiel mit eigener Farbe anlegen, Link verschicken, Start mit dem Fertig-Knopf
- Einstellbare Spielzugdauer, Einfrierdauer und einstellbarer Planungsschluss
- Alle Regeln oben auf dem Standardbrett, dazu der Fertig-Knopf bei langen und der Pause-Knopf bei kurzen Spielzügen
- Bedienung am Handy und am Computer
- Langsame Leitung, Aussetzer, unbegrenzte Pause und Rückkehr wie oben beschrieben

Stufe 1 ist fertig, wenn zwei Leute auf zwei Geräten in verschiedenen Netzen eine schnelle Partie bis zum Sieg spielen können. Die Regeln werden zusätzlich ohne Netz automatisch getestet.

**Stufe 2: Teams und Zuschauer.** Bis zu zehn Teilnehmer, alle direkt miteinander verbunden. Mehrere Spieler pro Farbe, gemeinsamer Plan, Weiterspielen, wenn jemand aus dem Team fehlt, und Zuschauer.

**Stufe 3: Viele Zuschauer.** Beliebig viele Beobachter, die das Spiel untereinander weiterreichen, und das große Brett.

**Später möglich:** Ein zweiter Figurensatz zur Auswahl, der bekannte Satz von Cburnett von Wikimedia. Er soll wahlweise unter BSD stehen, das ist vor dem Einbau am Original zu prüfen. Ebenfalls möglich ist der Satz Spatial von Maurizio Monge, MIT-Lizenz, zum Beispiel mit [diesen Farben und Schatten](https://maurimo.github.io/chess-art/configure.html#b2=0b5394&b1=9fc5e8&bs=ffffff&ws=ffffff&w2=cc0000&white-shadow=e69138&black-shadow=9fc5e8&w1=ffd966&set=spatial&shadow-blur=45&shadow-slant=3).

## Grenzen

- **Schummeln:** Ein absichtlich veränderter Browser könnte gegnerische Pläne vorab lesen. Das wird wie 2022 in Kauf genommen.
- **Beliebig viele:** Bis zu zehn Teilnehmer sind direkt miteinander verbunden, weitere werden abgewiesen. Getestet ist das bisher nur auf einem Rechner, nicht in echten Netzen. Viele Beobachter brauchen das Weiterreichen aus Stufe 3.
- **Strenge Netze:** Manche Netze verhindern direkte Verbindungen. Dann hilft nur ein fremder Vermittlungsserver (TURN), etwa von metered.ca. Er kommt erst dazu, wenn Tests zeigen, dass er nötig ist.
- **Handy im Hintergrund:** Wechselt man auf dem iPhone die App, hält iOS die Seite an. Ist man Spieler, pausiert das Spiel dann.

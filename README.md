# Worship-Band-Planer

Webapp zur Semesterplanung einer Worship-Band: Der Admin erstellt ein Doodle
mit allen Celebration-Daten, die Band trägt Rollen und Verfügbarkeiten ein,
und beim Schliessen wird automatisch ein fairer Semesterplan generiert, der
manuell angepasst und als PDF exportiert werden kann.

## Features

- **Doodle erstellen:** Titel, Daten der Celebrations, Admin-Passwort
- **Besetzung konfigurierbar:** Standard ist 1 Worship Leader, 4 Vocals,
  1 Bass, 1-2 E-Gitarre, 0-1 A-Gitarre, 1 Drums, 1 Keys. Über «Bearbeiten»
  lassen sich Rollen umbenennen, per Ziehen umsortieren, hinzufügen und
  entfernen (mit Rückgängig), die Anzahl pro
  Celebration (Mindest- und Höchstanzahl) festlegen und bestimmen, welche
  Rollen MD sein können. Unter «Kombinationen» wird pro Rollenpaar
  festgelegt, was dieselbe Person am gleichen Termin zusammen übernehmen
  darf (z.B. Vocals + Drums, aber nicht Worship Leader + Drums). Eine
  Rolle kann zudem auf «Nur zusammen mit einer dieser Rollen» stehen: Dann
  wird sie nur eingeteilt, wenn dieselbe Person am Termin auch eine der
  kombinierten Rollen übernimmt (Standard bei der A-Gitarre, die nur zum
  eigenen Gesang gespielt wird)
- **Teilnehmer-Link:** Name, Rollen aus der konfigurierten Besetzung,
  optional MD und pro Datum Ja / Vielleicht / Nein
- **Automatischer Plan** beim Schliessen nach der konfigurierten Besetzung,
  inklusive MD (Tag auf einer der eingeteilten Personen)
- **Fairness:** Alle spielen ähnlich oft, möglichst nicht zwei Wochen
  hintereinander; «Vielleicht» wird nur genutzt wenn nötig. Wer singt und
  ein Instrument spielt, kommt bei beidem ähnlich oft zum Zug (nicht genau
  halbe-halbe, denn wer nur ein Instrument spielt, behält den Grossteil
  davon). Bei Gleichstand kommt zum Zug, wer länger nicht gespielt hat,
  sonst entscheidet ein fixes Los pro Termin (nie das Alphabet)
- **Zusatzplätze nur mit «Ja»:** Plätze über dem Minimum (z.B. die 2.
  E-Gitarre) bekommen nur Leute, die «Ja» gesagt haben. Steht in der Rolle
  schon jemand mit «Vielleicht», übernimmt das «Ja» dessen Platz, denn dann
  wird das «Vielleicht» nicht mehr gebraucht
- **Wunsch «max. pro Monat»:** Zusätzliche Plätze über dem Minimum (z.B.
  die 2. E-Gitarre) bekommt nur, wer seinen Monatswunsch noch nicht
  ausgeschöpft hat. Darüber eingeteilt wird nur, wer für das Minimum
  gebraucht wird und sonst niemand kann. Einzige Ausnahme: Damit ein
  Termin überhaupt einen MD hat, darf jemand höchstens 1× pro Monat über
  seinen Wunsch eingeteilt werden, und auch dann nur auf einem
  Pflichtplatz. Ein Feinschliff nach dem ersten Durchgang verschiebt
  Einsätze innerhalb des Monats, damit Wünsche eingehalten werden und MDs
  dort landen, wo sonst keiner wäre
- **Warnungen,** wo die Ziel-Besetzung nicht erreicht werden kann
- **Plan-Editor** für manuelle Anpassungen, Wieder-Öffnen und Neu-Generieren
- **Admin auf dem Handy:** Statt der breiten Tabellen eine Datumsleiste und
  ein Termin nach dem anderen. Im Plan mit den Hinweisen des Termins, bei
  den Verfügbarkeiten wer kann (die Eingeteilten zuerst) oder pro Person
  alle Antworten Monat für Monat. Ungespeicherte Änderungen zeigt eine
  Leiste am unteren Rand
- **Titel, Termine und Besetzung nachträglich ändern** im Admin-Bereich:
  Entfernte Termine fallen samt Einteilung aus dem Plan, neue Termine
  starten im Plan leer. Bei einer entfernten Rolle fällt ihre Spalte aus dem
  Plan und die Angabe aus den Einträgen, neue Rollen starten leer
- **PDF-Export** als Quer-Tabelle (Datum × Rollen)

## Setup

1. **Supabase-Projekt erstellen** auf [supabase.com](https://supabase.com)
   (Free Tier reicht).
2. Im Supabase **SQL Editor** den Inhalt von `supabase/schema.sql` ausführen.
   Bei einer bestehenden Datenbank stattdessen die noch fehlenden Dateien aus
   `supabase/migrations/` der Reihe nach ausführen.
3. `.env.local.example` nach `.env.local` kopieren und die Werte aus
   *Project Settings → API* eintragen (`SUPABASE_URL` und
   `SUPABASE_SERVICE_ROLE_KEY`).
4. Lokal starten:

   ```bash
   npm install
   npm run dev
   ```

   Die App läuft auf [http://localhost:3000](http://localhost:3000).

## Deployment (Vercel)

1. Repository auf GitHub pushen.
2. Projekt auf [vercel.com](https://vercel.com) importieren.
3. Die beiden Umgebungsvariablen `SUPABASE_URL` und
   `SUPABASE_SERVICE_ROLE_KEY` in den Vercel-Projekteinstellungen setzen.
   Optional `CRON_SECRET` (zufälliger String, mindestens 16 Zeichen), damit
   nur Vercel den Keep-Alive-Endpunkt aufrufen kann.
4. Deployen – fertig.

Supabase pausiert Gratis-Projekte nach einer Woche ohne Datenbank-Anfragen.
Damit das zwischen den Semestern nicht passiert, rufen drei tägliche Vercel
Cron Jobs (`vercel.json`) den Endpunkt `/api/keep-alive` auf, der eine
kleine Abfrage macht. Die Cron Jobs laufen nur auf dem Production-Deployment.

## Ablauf

1. Admin öffnet `/`, erstellt das Doodle und erhält zwei Links:
   - **Band-Link** `/d/<id>` zum Teilen
   - **Admin-Link** `/d/<id>/admin` (mit Passwort geschützt)
2. Die Band füllt Rollen und Verfügbarkeiten aus (Einträge können über den
   eigenen Namen jederzeit wieder geladen und angepasst werden).
3. Admin schliesst das Doodle → Plan wird generiert.
4. Admin passt den Plan bei Bedarf an, speichert und lädt das PDF herunter.
   Wieder-Öffnen ist möglich; der Plan bleibt dabei erhalten und kann auf
   Wunsch neu generiert werden.

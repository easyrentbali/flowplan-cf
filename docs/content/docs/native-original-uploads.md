---
keywords: nativ, Original, Upload, Multipart, SHA256, Cloudflare
---

# Native Original-Uploads

Integrationen laden große Originalanhänge mit begrenztem Worker-Speicher hoch.

### Native Original-Uploads {since=0.15.1}

Auf der nativen Cloudflare-Installation laden Integrationen Originaldateien ohne Fotos mit begrenztem Speicher über `/api/uploads` hoch. Beim Start `nativeSha256` (SHA256 des Originals) und `fields.pageId` angeben; danach die zurückgegebene Teilgröße verwenden und Status-, Teil- und Abschlussanfragen um `?native=1` ergänzen. Die Person benötigt Bearbeitungsrechte. Teile kommen der Reihe nach; wiederholte Teile müssen identische Bytes enthalten. Der Abschluss prüft Größe und Prüfsumme vor dem Speichern des Dateieintrags. Sitzungen gehören ihrer Person und laufen nach sechs Stunden ab. JPEG und PNG nutzen den normalen Foto-Upload einschließlich Entfernung von Standortdaten. Uploadgrenzen, Speicherquoten und Tokenrechte gelten weiterhin.

### Native Schema-Importe {since=0.15.1}

Neue leere gespeicherte Eigenschaften im nativen Cloudflare-Betrieb indexieren nicht alle vorhandenen Einträge innerhalb der Schema-Transaktion neu. Spätere Zelländerungen aktualisieren weiterhin Suche und KI-Index. Änderungen bestehender Lese- und Suchregeln, entfernte Eigenschaften, berechnete Eigenschaften und wiederhergestellte Werte behalten die vollständige Aktualisierung bei. Die native Journalgrenze bleibt unverändert.

Native Rückverweise berücksichtigen auch entfernte und neue Verweiszeilen pro Transaktion. Seiten bleiben nach großen Importen lesbar, ohne die Journalgrenze anzuheben.

Datensatzvorschauen im nativen Betrieb werden in Gruppen von80 Einträgen aktualisiert. Entfernte Markierungen und neue Vorschauen passen auch nach großen Importen unter die unveränderte Journalgrenze.

Beim Verschieben unter eine Seite im selben Bereich bleiben die Bereichszuweisungen der Unterseiten ohne unnötige Schreibvorgänge erhalten. Echte Bereichswechsel aktualisieren weiterhin die Unterseiten und prüfen Berechtigungen und Schutz.

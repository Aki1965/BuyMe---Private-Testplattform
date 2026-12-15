# BuyMe · Käuferablauf in der Netlify-Vorschau

1. Öffne in der Deploy Preview die Seite `/backend-preview.html` und klicke beim gewünschten Angebot auf **Angebot ansehen**.
2. Melde dich über **Anmelden und Deal starten** mit deinem bestätigten Testkonto an. Danach landest du wieder beim Angebot. Im selben Tab und auf derselben Vorschau-Adresse erkennt der Marktplatz auch die bereits bestehende Anmeldung aus `account.html`.
3. Lege das Angebot in den Warenkorb. Unter **Warenkorb** kannst du Stückzahlen ändern, Positionen entfernen und Deutschland oder Österreich als Lieferland wählen.
4. Wähle **Weiter zur Bestellung**, prüfe die Beträge und klicke auf **Testbestellung abschließen**. Die Bestätigung zeigt Bestellnummer und Deal-Referenzen.

Für das ursprüngliche Tablet-Testangebot wurden ausdrücklich 0,00 € Versand nach Deutschland und 6,90 € nach Österreich hinterlegt. Bei anderen Angeboten gelten die freigegebenen Verkäuferangaben. Versand wird je Verkäufer und gleichem Tarif einmal berücksichtigt. Gültige veröffentlichte Angebote zeigen das hinterlegte Test-Cashback.

Käuferprofil, Warenkorb, Bestellsnapshot und Deals gehören zur verifizierten Testidentität. Supabase kalkuliert den Zahlbetrag erneut und prüft den zuletzt gezeigten Warenkorb. Bei geänderten Konditionen muss der Käufer die neue Übersicht bestätigen. Wiederholte Anfragen mit derselben Bestellreferenz erzeugen keine zweite Bestellung. Es werden ausschließlich simulierte Vorgänge im Testprojekt gespeichert. Es gibt keine Zahlungsdaten, Zahlungsschnittstelle oder Auszahlungen.

Die Oberfläche für diesen Kaufablauf ist auf Netlify Deploy Previews beschränkt. Der vorhandene lokale Demo-Ablauf bleibt über **Testzugänge** erreichbar.

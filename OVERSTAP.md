# Van v1 naar v2 op Unraid

V2 gebruikt dezelfde container, poort en gegevensmap als v1. Je foto's blijven staan. Reken op een kwartier.

Heb je v2 eerst op je pc gebruikt, dan neem je die gegevens mee met één back-upbestand.

## 1. Back-up van v2 op je pc

1. Open v2 op je pc en ga naar **Instellingen > Importeren en back-up > Back-up downloaden**.
2. Voer vanaf nu op je pc niets meer in en sluit v2 daar af.

Sla deze stap over als je v2 nog niet hebt gebruikt.

## 2. Is v1 helemaal meegenomen?

Kijk in v1 op je server of je daar nog transacties of trades hebt ingevoerd nadat je v2 op je pc vulde. Voer die eerst in v2 op je pc in en maak de back-up opnieuw: stap 5 vervangt alles wat op de server staat.

## 3. Kopie van de gegevensmap

1. Ga in Unraid naar **Docker**, klik op **profit-monitor** en kies **Stop**.
2. Open de terminal (`>_`) en maak een kopie:

   ```sh
   cp -a /mnt/user/appdata/profit-monitor /mnt/user/appdata/profit-monitor-v1
   ```

## 4. Bijwerken

1. Wacht tot **Build Docker image** op de pagina **Actions** van GitHub een groen vinkje heeft.
2. Klik in Unraid bij **Docker** op **Check for updates** en daarna bij profit-monitor op **apply update**.
3. Staat de container nog uit, klik dan op **Start**. Open de app. Links staat nu een menu met **Overzicht**, **Voorraad**, **Orders** en **Grading**. Zie je het oude scherm, ververs dan met Ctrl+F5.

## 5. Gegevens van je pc terugzetten

1. Ga op de server naar **Instellingen > Importeren en back-up > Spreadsheet of back-up inlezen**.
2. Kies het bestand uit stap 1 en bevestig.
3. Vergelijk het saldo, het aantal stuks voorraad en het aantal orders met je pc.

## 6. Koppelingen opnieuw instellen

Deze zitten bewust niet in de back-up.

- **Outlook:** vul bij **Instellingen** dezelfde Application (client) ID in en log in met de code. Kies dezelfde map en dezelfde startdatum als eerst. Orders die al bekend zijn, worden niet nog eens geboekt.
- **Firefox-add-on:** neem bij **Instellingen** het nieuwe adres en de nieuwe koppelsleutel over in de add-on.

## 7. Inlog aanzetten (aangeraden)

Vul in Unraid bij de container `AUTH_USER` en `AUTH_PASSWORD` in, onder **Show more settings**. V2 bewaart ook de sleutel waarmee je mailbox gelezen wordt. De add-on blijft gewoon werken.

Zet de poort niet open op je router. Van buitenaf gebruik je WireGuard of Tailscale.

## Terug naar v1

1. Stop de container.
2. Zet de kopie terug. De map van v2 blijft bewaard:

   ```sh
   mv /mnt/user/appdata/profit-monitor /mnt/user/appdata/profit-monitor-v2
   cp -a /mnt/user/appdata/profit-monitor-v1 /mnt/user/appdata/profit-monitor
   ```

3. Zet bij de container **Repository** op `ghcr.io/brammeketv/profit-monitor-pkmn:sha-a5a166d` en klik op **Apply**.

Wil je later weer naar v2, zet dan `:latest` terug.

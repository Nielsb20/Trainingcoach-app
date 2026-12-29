/**
 * Elk begrip op één plek uitgelegd, zodat het op elk scherm hetzelfde betekent.
 * Verandert een berekening of een grens, pas dan ook de zin hier aan; de bron
 * staat erachter.
 */
export const BEGRIPPEN = {
  // vormNaam in uiHelpers, computeForm in calculations
  vorm: ["Vorm", "Hoe fris je bent: fitheid min vermoeidheid, plus je herstel. Boven 5 ben je fris, van −10 tot 5 in balans, onder −10 licht belast en onder −30 zwaar belast."],
  fitheid: ["Fitheid", "Je gemiddelde belasting per dag over ongeveer zes weken, met wat je buiten je trainingen om deed erbij. Stijgt langzaam als je regelmatig traint."],
  vermoeidheid: ["Vermoeidheid", "Hetzelfde, maar dan over ongeveer een week. Schiet omhoog na een zware training en zakt na een paar dagen rust."],
  herstelpunten: ["Herstel", "Wat je slaap, nachthartslag en HRV aan je vorm veranderen, van −20 tot +5. Slechte nachten tellen zwaarder dan goede."],
  belasting: ["Belasting", "Hoeveel een training van je vraagt, in punten: hoe lang en hoe zwaar. Een uur zo hard als je een uur kunt volhouden is 100."],
  // dagactiviteit.js op de server
  actiefOverdag: ["Actief overdag", "Periodes van minstens tien minuten waarin je hartslag duidelijk boven rust lag, buiten je trainingen om. De punten zijn berekend zoals bij een wandeling, en tellen standaard voor de helft mee in je belasting en je vorm. Per dag kun je Niet, Licht, Gewoon of Zwaar kiezen."],
  normaal: ["Normaal", "Wat voor jou gewoon is, gerekend over de vier weken ervoor. Bij slaap, hartslag en HRV is dat je middelste nacht, zodat één heel slechte nacht het niet verschuift. Bij je trainingen is het je gemiddelde."],
  meestal: ["Meestal A tot B", "Waar de meeste van je nachten in vallen. Dat is ook de grijze band in het grafiekje."],
  rpe: ["RPE", "Hoe zwaar de hele training voelde, van 1 tot 10. Bij 3 kun je makkelijk praten, 5 is stevig, 7 is zwaar, en bij 10 kon je echt niet meer."],
  srpe: ["sRPE", "Minuten × RPE, de maat die de coach voor kracht te lezen krijgt. Deel door 6 en je hebt de punten die elders in de app staan."],
  // recovery.js
  nachthartslag: ["Nachthartslag", "Je gemiddelde hartslag terwijl je sliep. Lager dan normaal is gunstig. Hoger kan komen door zwaar trainen, alcohol, stress of ziek worden."],
  rusthartslag: ["Rust-HR", "De dagwaarde van je horloge. Die kan in de loop van de dag nog zakken."],
  hrv: ["HRV", "Hoeveel de tijd tussen je hartslagen wisselt, in milliseconden. Hoger dan normaal is meestal gunstig. Vergelijk alleen met jezelf, want het verschilt sterk per persoon."],
  slaapscore: ["Slaapscore", "Een cijfer van Garmin van 0 tot 100 voor je hele nacht. Hij telt niet mee in je vorm, want slaap, hartslag en HRV tellen al los mee."],
  slaapfasen: ["Diep, licht, REM", "Je slaapfasen, geschat door je horloge of band. In diepe slaap herstelt vooral je lichaam, in REM vooral je hoofd."],
  oranjeTegel: ["Oranje tegel", "Deze meting wijkt genoeg af om rekening mee te houden: nachthartslag 10 slagen hoger, HRV een vijfde lager, of een nacht die veel korter is dan normaal. Ook een hele week iets minder telt."],
  // calculations.js
  ftp: ["FTP", "Het vermogen dat je ongeveer een uur kunt volhouden. Je zones, je binnentrainingen en je belasting op de fiets zijn hierop gebaseerd."],
  geschatteFtp: ["Geschatte FTP", "Wat de app uit je ritten afleidt. Hij telt pas lager dan je ingevulde FTP als je lang genoeg bijna voluit reed. Een FTP-test is betrouwbaarder."],
  wattPerKg: ["W/kg", "Je vermogen gedeeld door je gewicht. Dat bepaalt vooral hoe snel je bergop bent."],
  hartslagzones: ["Hartslagzones", "Vijf stappen tussen je rust- en maximale hartslag. Zone 1 is heel rustig, in zone 2 kun je nog praten, vanaf zone 4 wordt het echt zwaar."],
  vermogenszones: ["Vermogenszones", "Zeven stappen op basis van je FTP. Zone 2 is 55 tot 75%, zone 4 ligt rond je FTP en zone 5 tot en met 7 zijn korte, harde inspanningen."],
  np: ["NP", "Genormaliseerd vermogen: wat de rit je kostte als je gelijkmatig had gereden. Bij veel optrekken en klimmen ligt het hoger dan je gemiddelde."],
  intensiteit: ["Intensiteit (IF)", "Je vermogen gedeeld door je FTP, of een schatting uit je hartslag. 0,7 is een rustige duurrit, 1,0 is een uur voluit."],
  besteVermogen: ["Beste vermogen", "Het hoogste gemiddelde dat je zo lang volhield. Bij 5min lees je dus je beste vijf minuten."],
  klimmen: ["↑ hm en hm/km", "Het aantal hoogtemeters, en hoeveel dat per kilometer is. Zo zie je of twee ritten even zwaar terrein hadden."],
  cadans: ["Cadans", "Hoe vaak je trappers per minuut rondgaan. Bij hardlopen is het je aantal passen."],
  // dashboard.js
  volume: ["Getild of volume", "Gewicht × herhalingen, opgeteld over alle sets. Oefeningen zonder gewicht tellen hier niet in mee."],
  besteSet: ["Beste set", "Je zwaarste set van de laatste keer. Bij gelijk gewicht de set met de meeste herhalingen."],
  verschil: ["Verschil", "Je beste set naast die van minstens vier weken eerder, of je eerste keer als je nog niet zo lang bezig bent."],
  vorigeKeer: ["Beter, gelijk of lichter", "Je beste set per oefening naast die van de vorige keer. Bij gelijk gewicht tellen de herhalingen."],
  // estimateOneRepMax
  maximum: ["Geschat maximum", "Wat je ongeveer één keer zou kunnen tillen, berekend uit je sets. Zo zijn 3 × 5 en 3 × 10 te vergelijken."],
  // PlannerTab en routes/planned.js
  voorspeldeVorm: ["Vorm bij een dag", "Hoe fris je naar schatting aan die dag begint als je alles doet wat er gepland staat."],
  extra: ["Extra", "Een training die je deed maar die niet gepland was. Hij telt gewoon mee in je belasting."],
  afvinken: ["Rondje", "Zelf afvinken. Meestal hoeft dat niet: een training die binnenkomt vinkt de app zelf af."],
  opgevolgd: ["Opgevolgd", "Hoeveel van je geplande trainingen je deed, van wat al voorbij is. Extra trainingen tellen hier niet mee."],
  blokplan: ["Blokplan", "Een plan in grote lijnen voor de komende 8 tot 12 weken. De losse trainingen vult de coach steeds één à twee weken vooruit in."],
  // standaardTrainingen.js en BlokkenGrafiek
  erg: ["ERG-modus", "De trainer regelt de weerstand, zodat je altijd het gevraagde vermogen trapt. Trap je langzamer, dan wordt het zwaarder."],
  blokken: ["Het plaatje", "Van links naar rechts de tijd, de hoogte is het vermogen. Oranje blokken zijn zwaar, vanaf ongeveer 88% van je FTP."],
  sweetspot: ["Sweet spot", "Rond 90% van je FTP: zwaar genoeg om sterker te worden, maar nog goed vol te houden."],
  drempel: ["Drempel", "Rond je FTP, de grens van wat je lang kunt volhouden."],
  vo2max: ["VO2max", "Korte blokken boven je FTP, om te vergroten hoeveel zuurstof je kunt gebruiken."],
};

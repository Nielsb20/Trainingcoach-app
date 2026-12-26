/**
 * Vaste trainingen voor als er niets gepland staat.
 *
 * Bewust een korte lijst van bekende vormen, één per soort prikkel. Wat er in
 * jouw week past bepaalt de coach; dit is voor de dag dat je gewoon wilt rijden.
 * Zelfde blokken als een geplande training, dus ook in procenten van je FTP.
 */
const warmup = { soort: "warmup", minuten: 10, pctFtp: 45, pctFtpTot: 70 };
const cooldown = { soort: "cooldown", minuten: 5, pctFtp: 60, pctFtpTot: 40 };

export const STANDAARD_TRAININGEN = [
  {
    naam: "Herstelrit",
    uitleg: "Losrijden na een zware dag.",
    structuur: [
      { soort: "warmup", minuten: 5, pctFtp: 40, pctFtpTot: 50 },
      { soort: "herstel", minuten: 30, pctFtp: 50 },
      { soort: "cooldown", minuten: 5, pctFtp: 50, pctFtpTot: 40 },
    ],
  },
  {
    naam: "Duurrit",
    uitleg: "Rustig en gelijkmatig, voor je basis.",
    structuur: [warmup, { soort: "duur", minuten: 45, pctFtp: 68 }, cooldown],
  },
  {
    naam: "Sweet spot 3x10",
    uitleg: "Stevig maar vol te houden, net onder je drempel.",
    structuur: [warmup, { soort: "interval", herhalingen: 3, aanMinuten: 10, uitMinuten: 4, aanPctFtp: 90, uitPctFtp: 55 }, cooldown],
  },
  {
    naam: "Drempel 4x8",
    uitleg: "Zwaar: vier blokken op je FTP.",
    structuur: [warmup, { soort: "interval", herhalingen: 4, aanMinuten: 8, uitMinuten: 4, aanPctFtp: 100, uitPctFtp: 50 }, cooldown],
  },
  {
    naam: "VO2max 5x3",
    uitleg: "Heel zwaar: korte blokken boven je FTP. Alleen als je fris bent.",
    structuur: [warmup, { soort: "interval", herhalingen: 5, aanMinuten: 3, uitMinuten: 3, aanPctFtp: 115, uitPctFtp: 45 }, cooldown],
  },
];

/**
 * De ramptest: na het inrijden elke minuut een stap erbij, tot je het niet meer
 * rond krijgt. Je FTP is driekwart van je beste minuut. De stappen lopen door
 * tot ver boven wat iemand haalt, want de test stopt als jij stopt.
 */
const STAPPEN = 25;
export const FTP_TEST = {
  type: "FTP-test",
  test: true,
  structuur: [
    { soort: "warmup", minuten: 5, pctFtp: 40, pctFtpTot: 46, tekst: "Rijd rustig in, rond de 90 omwentelingen" },
    ...Array.from({ length: STAPPEN }, (_, i) => ({
      soort: "duur", stap: true, label: `Stap ${i + 1}`, minuten: 1, pctFtp: 46 + 6 * i,
      tekst: "Blijf zitten en houd je cadans vast, zo lang je kunt",
    })),
    { soort: "cooldown", label: "Klaar, uitrijden", minuten: 5, pctFtp: 40, tekst: "Fiets rustig uit en druk dan op Stop voor je uitslag" },
  ],
};
/** Zonder ingevulde FTP begint de test op stappen die voor bijna iedereen te doen zijn. */
export const TEST_ZONDER_FTP = 150;

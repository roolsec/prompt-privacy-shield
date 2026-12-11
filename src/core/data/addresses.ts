export const US_STATES_SRC =
  "(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)";

export const US_STREET_SUFFIX_SRC =
  "(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Drive|Dr|Lane|Ln|Court|Ct|Circle|Cir|Way|Place|Pl|Parkway|Pkwy|Highway|Hwy|Terrace|Ter|Trail|Trl|Alley|Aly|Loop|Sq|Square|Plaza|Plz|Crescent|Cres)\\.?";

export const UNIT_TAIL_SRC =
  "(?:[ \\t]*,?[ \\t]*(?:Apt|Apartment|Suite|Ste|Unit|Bldg|Building|Fl|Floor|Rm|Room|#|кв\\.?|квартира|оф\\.?|офис|подъезд|этаж)\\.?(?:[ \\t]*[A-Za-zА-ЯЁІЇЄҐа-яёіїєґ0-9-]+)?)?";

export const EU_COMPOUND_STREET_SUFFIX_SRC =
  "(?:strasse|straße|gasse|weg|platz|allee|damm|ufer)\\.?";

export const EU_STREET_SUFFIX_SRC =
  "(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Close|Gardens|Drive|Walk|Way|Row|Rise|Mews|Grove|Strasse|Straße|Str|Gasse|Weg|Platz|Allee|Ring|Damm|Ufer|Rue|Impasse|Allée|Cours|Place|Calle|Avenida|Paseo|Plaza|Via|Viale|Piazza|Corso|Rua|Ulica|Ul|Aleja|Al|Plac|Osiedle)\\.?";

export const EU_STREET_PREFIX_SRC =
  "(?:Rue|Avenue|Boulevard|Place|Impasse|Allée|Cours|Quai|Passage|Square|Calle|C\\/|Avenida|Av\\.?|Paseo|Plaza|Carrera|Ronda|Travesía|Via|Viale|Piazza|Piazzale|Corso|Vicolo|Largo|Rua|Praça|Travessa|Ulica|Ul\\.?|Aleja|Al\\.?|Plac|Pl\\.?)";

export const CYR_STREET_PREFIX_SRC =
  "(?:ул\\.?|улица|пр-т\\.?|пр-кт\\.?|проспект|пер\\.?|переулок|б-р\\.?|бульвар|пл\\.?|площадь|ш\\.?|шоссе|наб\\.?|набережная|проезд|пр-д|туп\\.?|тупик|аллея|вул\\.?|вулиця|пров\\.?|провулок|майдан)";

export const ADDRESS_FIELD_LABELS: readonly string[] = [
  "shipping address",
  "billing address",
  "street address",
  "home address",
  "delivery address",
  "mailing address",
  "postal address",
  "address",
  "адрес доставки",
  "домашний адрес",
  "юридический адрес",
  "почтовый адрес",
  "адрес",
  "адреса доставки",
  "адреса",
  "adresse",
  "anschrift",
  "lieferadresse",
  "rechnungsadresse",
  "dirección",
  "direccion",
  "domicilio",
  "indirizzo",
  "endereço",
  "endereco",
  "adres zamieszkania",
  "adres",
  "收货地址",
  "地址",
  "お届け先住所",
  "住所",
  "배송지 주소",
  "주소",
];

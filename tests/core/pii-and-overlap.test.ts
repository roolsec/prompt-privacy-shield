import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectPrivacyMatches, redactText } from "../../src/core/index.js";

describe("core PII detection, overlap priority, and MASK splitting", () => {
  it("detects Cyrillic FIO/initials, Latin names, and Baltic/Romanian/Turkish diacritics", () => {
    const text = [
      "Договір з Іван Петрович Петренко та Олена Коваленко.",
      "ПІБ: Петренко І.І.",
      "Full Name: Miller, Thomas",
      "Customer: please check my order status",
      "Assigned to Dr. Ştefan Ionescu and Kārlis Bērziņš.",
      "User Claire Bernard requested review.",
      "Запит Помилка буде розглянута у Січні.",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const names = matches.filter((m) => m.category === "NAME").map((m) => m.value);

    assert.equal(names.includes("Іван Петрович Петренко"), true);
    assert.equal(names.includes("Олена Коваленко"), true);
    assert.equal(names.includes("Петренко І.І."), true);
    assert.equal(names.includes("Miller, Thomas"), true);
    assert.equal(names.includes("Dr. Ştefan Ionescu"), true);
    assert.equal(names.includes("Claire Bernard"), true);

    assert.equal(names.some((n) => n.includes("please")), false);
    assert.equal(names.some((n) => n.includes("Запит")), false);
    assert.equal(names.some((n) => n.includes("Помилка")), false);
  });

  it("detects Cyrillic names and FIO preceded by capitalized words", () => {
    const text = [
      "Привіт Іван Петренко",
      "Працівник Олена Коваленко",
      "Клієнт Іван Петрович Петренко",
      "Шановний Олександр Сергійович Бондаренко",
      "Петренко Іван Петрович",
    ].join("\n");

    const names = detectPrivacyMatches(text)
      .filter((m) => m.category === "NAME")
      .map((m) => m.value);

    assert.deepEqual(names, [
      "Іван Петренко",
      "Олена Коваленко",
      "Іван Петрович Петренко",
      "Олександр Сергійович Бондаренко",
      "Петренко Іван Петрович",
    ]);
  });

  it("detects US, European, and Cyrillic street addresses", () => {
    const text = [
      "Shipping to 742 Evergreen St, Apt 4B, Austin, TX 78701.",
      "Office: Hauptstraße 12, 10117 Berlin",
      "Paris: Rue de la Paix 12, Paris",
      "Kyiv: вул. Хрещатик 22, кв. 5, Київ",
      "Address: 221B Baker St, London NW1 6XE",
      "Mail to P.O. Box 4512, Austin, TX 78701.",
    ].join("\n");

    const matches = detectPrivacyMatches(text);
    const addresses = matches.filter((m) => m.category === "ADDRESS").map((m) => m.value);

    assert.equal(addresses.includes("742 Evergreen St, Apt 4B, Austin, TX 78701"), true);
    assert.equal(addresses.includes("Hauptstraße 12, 10117 Berlin"), true);
    assert.equal(addresses.includes("Rue de la Paix 12, Paris"), true);
    assert.equal(addresses.some((a) => a.includes("Хрещатик 22")), true);
    assert.equal(addresses.includes("221B Baker St, London NW1 6XE"), true);
    assert.equal(addresses.includes("P.O. Box 4512, Austin, TX 78701"), true);

    const prose =
      "HTTP request 200 on localhost 8080, August 15, The first 10, standard 5, monitoring 10, material 3, string 5.";
    assert.equal(
      detectPrivacyMatches(prose).some((m) => m.category === "ADDRESS"),
      false
    );
  });

  it("splits adjacent NAME and ADDRESS fragments around injected MASK-* tokens", () => {
    const injectedToken = "MASK-KEY-ABCDEF234567";
    const text = [
      `Client Claire ${injectedToken} Bernard`,
      `Full Name: ${injectedToken} Miller`,
      `Full Name: Thomas ${injectedToken} Miller`,
      `ПІБ: ${injectedToken} Петренко`,
      `123 ${injectedToken} Main St, Austin, TX 78701`,
      `https://user:${injectedToken}@internal.corp/panel`,
    ].join("\n");

    const { maskedText, matches } = redactText(text);
    assert.equal(maskedText.includes(injectedToken), true);
    assert.equal(maskedText.includes("Claire"), false);
    assert.equal(maskedText.includes("Bernard"), false);
    assert.equal(maskedText.includes("Thomas"), false);
    assert.equal(maskedText.includes("Miller"), false);
    assert.equal(maskedText.includes("Петренко"), false);
    assert.equal(maskedText.includes("123"), false);
    assert.equal(maskedText.includes("Main St"), false);
    assert.equal(maskedText.includes("internal.corp"), false);

    // Ensure the existing placeholder itself was not re-masked and standalone placeholder yields zero matches.
    assert.equal(matches.some((m) => m.value.includes(injectedToken)), false);
    assert.equal(detectPrivacyMatches(`Full Name: ${injectedToken}`).length, 0);

    // Ensure 6-character minimum tokens also split adjacent NAME fragments without being re-masked.
    const shortToken = "MASK-KEY-ABCDEF";
    const shortResult = redactText(`Full Name: ${shortToken} Miller`);
    assert.equal(shortResult.maskedText.includes(shortToken), true);
    assert.equal(shortResult.maskedText.includes("Miller"), false);
    assert.equal(shortResult.matches.some((m) => m.value.includes(shortToken)), false);
  });

  it("respects customTerms, disabledCategories, and excludedValues", () => {
    const text =
      "Project Orion and Назар Вовк key is sk-proj-TestSyntheticKey000000000001 and alice@example.com";

    const matches = detectPrivacyMatches(text, {
      customTerms: [
        { term: "Project Orion", category: "OTHER" },
        { term: "Назар Вовк", category: "NAME" },
      ],
      disabledCategories: ["EMAIL"],
      excludedValues: ["sk-proj-TestSyntheticKey000000000001"],
    });

    assert.deepEqual(
      matches.map((m) => [m.category, m.value]),
      [
        ["OTHER", "Project Orion"],
        ["NAME", "Назар Вовк"],
      ]
    );

    const suppressedName = detectPrivacyMatches(text, {
      customTerms: [
        { term: "Project Orion", category: "OTHER" },
        { term: "Назар Вовк", category: "NAME" },
      ],
      disabledCategories: ["EMAIL", "NAME"],
      excludedValues: ["sk-proj-TestSyntheticKey000000000001"],
    });

    assert.deepEqual(
      suppressedName.map((m) => [m.category, m.value]),
      [["OTHER", "Project Orion"]]
    );
  });

  it("does not emit bare local-part or TLD fragments as EMAIL when splitting around MASK-*", () => {
    const matches = detectPrivacyMatches("alice@MASK-DOMAIN-ABCDEF234567.com");
    assert.equal(matches.some((m) => m.category === "EMAIL"), false);
  });

  it("preserves custom term category when /iu case-folding differs from .toLowerCase()", () => {
    const matches = detectPrivacyMatches("\u212Aelvin token", {
      customTerms: [{ term: "Kelvin", category: "KEY" }],
    });
    assert.equal(matches.length, 1);
    assert.equal(matches[0]?.category, "KEY");
    assert.equal(matches[0]?.value, "\u212Aelvin");
  });
});

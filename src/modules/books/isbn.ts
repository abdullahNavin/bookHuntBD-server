export interface NormalizedIsbn {
    isbn10: string | null;
    isbn13: string | null;
}

function normalizeDigits(value: string): string {
    return value
        .replace(/[০-৯]/g, (digit) => String("০১২৩৪৫৬৭৮৯".indexOf(digit)))
        .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)));
}

function isValidIsbn13(value: string): boolean {
    if (!/^\d{13}$/.test(value) || !value.startsWith("978") && !value.startsWith("979")) return false;
    const sum = [...value.slice(0, 12)].reduce(
        (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
        0
    );
    return (10 - (sum % 10)) % 10 === Number(value[12]);
}

function isbn10CheckDigit(firstNine: string): string {
    const sum = [...firstNine].reduce((total, digit, index) => total + Number(digit) * (10 - index), 0);
    const check = (11 - (sum % 11)) % 11;
    return check === 10 ? "X" : String(check);
}

function isValidIsbn10(value: string): boolean {
    if (!/^\d{9}[\dX]$/.test(value)) return false;
    const sum = [...value].reduce(
        (total, digit, index) => total + (digit === "X" ? 10 : Number(digit)) * (10 - index),
        0
    );
    return sum % 11 === 0;
}

/** Validate ISBN-10/13 check digits and return canonical forms when convertible. */
export function normalizeIsbn(raw: string | null | undefined): NormalizedIsbn | null {
    if (!raw?.trim()) return null;
    const compact = normalizeDigits(raw).toUpperCase().replace(/[^0-9X]/g, "");

    if (isValidIsbn13(compact)) {
        if (!compact.startsWith("978")) return { isbn10: null, isbn13: compact };
        const firstNine = compact.slice(3, 12);
        return { isbn10: `${firstNine}${isbn10CheckDigit(firstNine)}`, isbn13: compact };
    }

    if (isValidIsbn10(compact)) {
        const firstNine = compact.slice(0, 9);
        const isbn13Prefix = `978${firstNine}`;
        const sum = [...isbn13Prefix].reduce(
            (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
            0
        );
        const isbn13 = `${isbn13Prefix}${(10 - (sum % 10)) % 10}`;
        return { isbn10: compact, isbn13 };
    }

    return null;
}

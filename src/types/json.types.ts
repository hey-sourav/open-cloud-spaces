export type JsonValue = string | number | boolean | null | JsonData;
export type JsonData = { [key: string]: JsonValue } | JsonValue[];

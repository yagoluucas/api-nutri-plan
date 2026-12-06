import { conectarAoBancoDeDados } from '../../database/conexaoAoBanco.js';
import { Alimento } from '../../database/alimento.js';
import { IAlimentoSchema, IAlimento } from '../../interfaces/alimentos/modelAlimentosInterface.js';
const MINIMUM_TERM_MATCH_RATIO = 0.8;
const IGNORED_SEARCH_TERMS = new Set([
    'a',
    'as',
    'ao',
    'aos',
    'com',
    'da',
    'das',
    'de',
    'do',
    'dos',
    'e',
    'em',
    'na',
    'nas',
    'no',
    'nos',
    'o',
    'os',
    'para',
    'por'
]);

type AlimentoAutocomplete = Pick<IAlimento, 'codigoAlimento' | 'nomeAlimento'>;

function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getRelevantSearchTerms(foodName: string): string[] {
    const rawSearchTerms = foodName.split(' ').filter(word => word.trim() !== '');
    const relevantSearchTerms = rawSearchTerms.filter(term => !IGNORED_SEARCH_TERMS.has(term.toLowerCase()));

    return relevantSearchTerms.length > 0 ? relevantSearchTerms : rawSearchTerms;
}

function getMinimumRequiredTermMatches(totalTerms: number): number {
    if (totalTerms <= 3) {
        return totalTerms;
    }

    return Math.max(1, Math.floor(totalTerms * MINIMUM_TERM_MATCH_RATIO));
}

export async function obterAlimento(foodCode: string) {
    await conectarAoBancoDeDados();
    const result = IAlimentoSchema.safeParse(await Alimento.findOne({ codigoAlimento: foodCode }));
    return result.success ? result.data : null;
}

export async function pesquisarAlimentos(foodName: string, page: number, limit: number) {
    const normalizedFoodName = foodName.trim().replace(/\s+/g, ' ');
    const normalizedFoodNameLower = normalizedFoodName.toLowerCase();
    const searchTerms = getRelevantSearchTerms(normalizedFoodName);
    const normalizedSearchPhrase = searchTerms.join(' ');
    const normalizedSearchPhraseLower = normalizedSearchPhrase.toLowerCase();
    const minimumRequiredTermMatches = getMinimumRequiredTermMatches(searchTerms.length);
    const offset = (page - 1) * limit;
    await conectarAoBancoDeDados();
    const query = {
        $or: searchTerms.map(term => ({
            nomeAlimento: { $regex: escapeRegex(term), $options: "i" }
        }))
    };

    const escapedNormalizedFoodName = escapeRegex(normalizedFoodNameLower);
    const escapedNormalizedSearchPhrase = escapeRegex(normalizedSearchPhraseLower);
    const escapedFirstTerm = escapeRegex(searchTerms[0].toLowerCase());
    const escapedSearchTerms = searchTerms.map(term => escapeRegex(term.toLowerCase()));

    const alimentosRaw = await Alimento.aggregate<AlimentoAutocomplete>([
        { $match: query },
        {
            $addFields: {
                nomeAlimentoLower: { $toLower: "$nomeAlimento" },
                matchedTermsCount: {
                    $add: escapedSearchTerms.map(term => ({
                        $cond: [
                            {
                                $regexMatch: {
                                    input: { $toLower: "$nomeAlimento" },
                                    regex: term
                                }
                            },
                            1,
                            0
                        ]
                    }))
                },
                exactMatchPriority: {
                    $cond: [
                        {
                            $or: [
                                { $eq: [{ $toLower: "$nomeAlimento" }, normalizedFoodNameLower] },
                                { $eq: [{ $toLower: "$nomeAlimento" }, normalizedSearchPhraseLower] }
                            ]
                        },
                        0,
                        1
                    ]
                },
                startsWithSearchPriority: {
                    $cond: [
                        {
                            $or: [
                                {
                                    $regexMatch: {
                                        input: { $toLower: "$nomeAlimento" },
                                        regex: `^${escapedNormalizedFoodName}`
                                    }
                                },
                                {
                                    $regexMatch: {
                                        input: { $toLower: "$nomeAlimento" },
                                        regex: `^${escapedNormalizedSearchPhrase}`
                                    }
                                }
                            ]
                        },
                        0,
                        1
                    ]
                },
                firstTermAtStartPriority: {
                    $cond: [
                        {
                            $regexMatch: {
                                input: { $toLower: "$nomeAlimento" },
                                regex: `^${escapedFirstTerm}(\\b|[\\s,;()\\-/])`
                            }
                        },
                        0,
                        1
                    ]
                },
                wordBoundaryPriority: {
                    $cond: [
                        {
                            $or: [
                                {
                                    $regexMatch: {
                                        input: { $toLower: "$nomeAlimento" },
                                        regex: `(^|[\\s,;()\\-/])${escapedNormalizedFoodName}(\\b|[\\s,;()\\-/])`
                                    }
                                },
                                {
                                    $regexMatch: {
                                        input: { $toLower: "$nomeAlimento" },
                                        regex: `(^|[\\s,;()\\-/])${escapedNormalizedSearchPhrase}(\\b|[\\s,;()\\-/])`
                                    }
                                }
                            ]
                        },
                        0,
                        1
                    ]
                },
                nameLength: { $strLenCP: "$nomeAlimento" }
            }
        },
        { $match: { matchedTermsCount: { $gte: minimumRequiredTermMatches } } },
        {
            $sort: {
                exactMatchPriority: 1,
                startsWithSearchPriority: 1,
                firstTermAtStartPriority: 1,
                wordBoundaryPriority: 1,
                matchedTermsCount: -1,
                nameLength: 1,
                nomeAlimento: 1
            }
        },
        { $skip: offset },
        { $limit: limit + 1 },
        {
            $project: {
                _id: 0,
                codigoAlimento: 1,
                nomeAlimento: 1
            }
        }
    ]);

    const result = IAlimentoSchema.pick({ codigoAlimento: true, nomeAlimento: true }).array().safeParse(alimentosRaw);
    return result.success ? result.data : [];
}

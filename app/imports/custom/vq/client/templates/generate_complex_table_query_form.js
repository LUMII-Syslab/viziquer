// @ts-check
import { Interpreter } from '/imports/client/lib/interpreter.js';
import { Template } from "meteor/templating";
import { createVQ_Element } from '../js/VQ_Element.js'

import './generate_complex_table_query_form.html'
import { Button, getClasses, getPrefixes, getProperties, initReactComponents, rem, resolvePrefixedName } from '../js/complexTable.js';
import { createElement, useEffect, useState } from 'react';
import {
    ComplexPropertySelector,
    formatQuery,
    makeDefaultSelection,
    rewriteQueryWithPrefixes,
    reorderOptional,
} from "multicardinal-table";
import { makeEventHandler } from './event.js';

/** @type {*} */
let modalElement = null;


// NOTE: autoFillStrategy:
//   - "fromElement" -- props are retrieved from the info available in the visual element
//   - "topProps" -- most frequently occurring props for the element's type are selected
//   - "linkTopProps" -- like "topProps" but the current element is assumed to be a link
/**
 * @typedef {{
 *   autofillStrategy: "fromElement" | "topProps" | "linkTopProps",
 *   onAutoFillCompletion?: (selection: ComplexPropertySelection) => void,
 * }} ModalRequestEventPayload
 **/

/** @template {ModalRequestEventPayload} T */
const queryGeneratorModalRequest = /** @type {ReturnType<typeof makeEventHandler<ModalRequestEventPayload>>} */ (
    makeEventHandler()
);

/**
 * @param text {string}
 */
function setEditorText(text) {
    const yasqe = Template.sparqlForm_see_results.yasqe.get();
    const yasqe3 = Template.sparqlForm.yasqe3.get();

    yasqe.setValue(text);
    yasqe3.setValue(text);
}

function switchToEditorTab() {
    // @ts-ignore
    $('#vq-tab a[href="#sparql"]').tab('show');
}

/**
 * useState hook that immediately tries to fetch the needed properties.
 *
 * @param {string?} selectedType
 * @param {"Object" | "Data"} propertyType
 * @param {number} [limit]
 *
 * @return {Promise<{label: string, value: string}[]>}
 */
async function getPropertySuggestions(selectedType, propertyType, limit) {
    const props = await getProperties(selectedType, propertyType, limit);
    if (!props) return [];
    return props.map(({ iri, prefixedName }) => ({
        label: `${prefixedName}`,
        value: iri,
    }));
}

/**
 * @typedef {import("multicardinal-table").ComplexPropertySelection} ComplexPropertySelection
 * @typedef {import("multicardinal-table").SelectedProperty} SelectedProperty
 * @typedef {import("multicardinal-table").ConstraintNode} ConstraintNode
 * @typedef {import("multicardinal-table").EqualsConstraint} EqualsConstraint
 * @typedef {import("multicardinal-table").SuggestionsFetcher} SuggestionsFetcher
 * @typedef {import("multicardinal-table").Suggestion} Suggestion
 */

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

/**
 * What is known about a diagram element: its classes and (IRIs of) its properties.
 *
 * @typedef {{ types: string[], dataProps: string[], objectProps: string[] }} ElementInfo
 */

/**
 * Helper for building a selection out of property paths.
 */
function makeSelectionBuilder() {
    /** @type {ComplexPropertySelection} */
    const selection = makeDefaultSelection();
    let nextPropertyNumber = 1;
    let nextNodeNumber = 1;

    /**
     * @param {string[]} path
     * @param {{ mandatory?: boolean, hidden?: boolean }} [opts]
     * @return {string} id of the added property
     */
    function addProperty(path, opts = {}) {
        const id = `p${nextPropertyNumber++}`;
        selection.properties.push({
            id,
            alternatives: [path],
            mandatory: opts.mandatory ?? false,
            ...(opts.hidden ? { hidden: true } : {}),
        });
        return id;
    }

    /**
     * Require the item at `prefix` to be one of `types`.
     *
     * @param {string[]} prefix
     * @param {string[]} types
     */
    function addTypeConstraint(prefix, types) {
        if (types.length === 0) return;

        const propertyId = addProperty([...prefix, RDF_TYPE], { mandatory: true, hidden: true });
        /** @type {EqualsConstraint[]} */
        const equalsConstraints = types.map((type) => ({
            subType: "equals",
            id: `c${nextNodeNumber++}`,
            target: { kind: "property", propertyId },
            value: { kind: "literal", value: type },
        }));

        selection.constraints.push(
            equalsConstraints.length === 1
                ? equalsConstraints[0]
                : {
                    subType: "group",
                    id: `g${nextNodeNumber++}`,
                    operator: "or",
                    children: equalsConstraints,
                },
        );
    }

    /**
     * Add the element's type constraint and properties, all relative to `prefix`.
     *
     * @param {string[]} prefix
     * @param {ElementInfo} info
     */
    function addElement(prefix, info) {
        if (prefix.length > 0) addProperty(prefix);
        addTypeConstraint(prefix, info.types);
        for (const prop of [...info.dataProps, ...info.objectProps]) {
            addProperty([...prefix, prop]);
        }
    }

    return { selection, addProperty, addTypeConstraint, addElement };
}

/**
 * @param {ConstraintNode[]} nodes
 * @return {Generator<import("multicardinal-table").Constraint>}
 */
function* iterConstraints(nodes) {
    for (const node of nodes) {
        if (node.subType === "group") {
            yield* iterConstraints(node.children);
        } else {
            yield node;
        }
    }
}

/**
 * Find the class that the item at the end of `path` is required to be, if any.
 *
 * @param {ComplexPropertySelection} selection
 * @param {string[]} path
 * @return {string | null}
 */
function findClassOfPath(selection, path) {
    const typePath = [...path, RDF_TYPE];
    const typePropertyIds = new Set(
        selection.properties
            .filter(({ alternatives }) => alternatives.some((steps) => (
                steps.length === typePath.length
                    && steps.every((step, i) => step === typePath[i])
            )))
            .map(({ id }) => id),
    );

    for (const constraint of iterConstraints(selection.constraints)) {
        if (constraint.subType !== "equals" || constraint.negated) continue;
        const { target, value } = constraint;
        if (target.kind === "property" && typePropertyIds.has(target.propertyId)
            && value.kind === "literal" && value.value) {
            return value.value;
        }
    }

    return null;
}

/**
 * @type {SuggestionsFetcher}
 */
async function fetchSuggestions({ target, selection }) {
    if (target.kind === "propertyStep") {
        const property = selection.properties.find(({ id }) => id === target.propertyId);
        const steps = property?.alternatives[target.alternativeIndex] ?? [];
        const rdfType = findClassOfPath(selection, steps.slice(0, target.stepIndex));

        const [dataProps, objectProps] = await Promise.all([
            getPropertySuggestions(rdfType, "Data"),
            getPropertySuggestions(rdfType, "Object"),
        ]);

        /** @type {Map<string, Suggestion>} */
        const byValue = new Map();
        for (const it of [{ label: "rdf:type", value: RDF_TYPE }, ...dataProps, ...objectProps]) {
            if (!byValue.has(it.value)) byValue.set(it.value, it);
        }
        return [...byValue.values()];
    }

    if (target.kind === "constraintArg" && target.subType === "equals" && target.arg === "value") {
        const constraint = [...iterConstraints(selection.constraints)]
            .find(({ id }) => id === target.constraintId);
        if (constraint?.target.kind !== "property") return [];
        const { propertyId } = constraint.target;
        const property = selection.properties.find(({ id }) => id === propertyId);
        const isTypeProperty = property?.alternatives
            .some((steps) => steps[steps.length - 1] === RDF_TYPE);
        if (!isTypeProperty) return [];

        return getClasses()
            .then((res) => (res || []).map(({ iri, prefixedName }) => ({
                label: `${prefixedName}`,
                value: iri,
            })));
    }

    return [];
}

/**
 * Call `setClass` with selected element's type.
 *
 * @param {(newValue: ComplexPropertySelection) => void} setSelection
 */
function useSyncWithDiagram(setSelection) {
    /**
     * @param {string} val
     *
     * @return {string}
     **/
    function itemNameToPrefixedName(val) {
        const matches = val.split(/\s+/);

        // NOTE: Probably should find a first match that looks like prefixed name but this will do
        // for now
        return matches[0];
    }

    /**
     * @param {ModalRequestEventPayload} payload
     */
    async function syncSelectionToDiagramSelection(payload) {
        const { onAutoFillCompletion } = payload;

        // TODO: This function should maintain some sort of loading state. If the user starts
        // editing while this function is not finished, selection will most likely be overriden on
        // finish.
        const maybeSelection = await ({
            fromElement: fromElementSyncSelectionToDiagramSelection,
            topProps: topPropsSyncSelectionToDiagramSelection,
            linkTopProps: topPropsLinkSyncSelectionToDiagramSelection,
        })[payload.autofillStrategy]();
        if (maybeSelection) {
            setSelection(maybeSelection);
            if (onAutoFillCompletion) onAutoFillCompletion(maybeSelection);
        }
    }

    const dataLimit = 5;
    const objLimit = 2;

    /**
     * @param {{[key: string]: string}} prefixes
     * @param {Awaited<ReturnType<createVQ_Element>>} vqItem
     *
     * @return {Promise<ElementInfo>}
     */
    async function topPropsToElementInfo(prefixes, vqItem) {
        /** @type {ElementInfo} */
        const emptyInfo = { types: [], dataProps: [], objectProps: [] };
        if (!vqItem) return emptyInfo;

        /**
         * @param {string} itemName
         * @return {string | null}
         */
        function processItemName(itemName) {
            return resolvePrefixedName(prefixes, itemNameToPrefixedName(itemName))
        }

        const [resolvedClass, resolvedTypes] = await Promise.all([
            vqItem.getName().then(processItemName),
            vqItem
              .getClassList()
              .then((it) => {
                  if (typeof it !== "string") {
                      throw new Error(`expected the value to be string: ${it}`);
                  }
                  return it
                    .split("\n")
                    .map((itemName) => {
                        const res =  processItemName(itemName);
                        return res;
                    })
                    .filter((maybeName) => maybeName !== null);
              })
        ]);

        if (!resolvedClass) return { ...emptyInfo, types: resolvedTypes };

        const [dataProps, objectProps] = await Promise.all([
            getPropertySuggestions(resolvedClass, "Data", dataLimit)
                .then((res) => res.map(({ value }) => value)),
            getPropertySuggestions(resolvedClass, "Object", objLimit)
                .then((res) => res.map(({ value }) => value)),
        ]);

        return { types: resolvedTypes, dataProps, objectProps };
    }

    /**
     * @param {{[key: string]: string}} prefixes
     * @param {Awaited<ReturnType<createVQ_Element>>} vqItem
     *
     * @return {Promise<ComplexPropertySelection>}
     */
    async function topPropsToSelection(prefixes, vqItem) {
        const builder = makeSelectionBuilder();
        builder.addElement([], await topPropsToElementInfo(prefixes, vqItem));
        return builder.selection;
    }

    /**
     * @return {Promise<ComplexPropertySelection | null>}
     **/
    async function topPropsSyncSelectionToDiagramSelection() {
        const elements = Interpreter.editor.getSelectedElements();
        const firstKey = Object.keys(elements)[0];

        const [vqItem, prefixes] = await Promise.all([
            createVQ_Element(firstKey),
            getPrefixes(),
        ]);

        return vqItem
            ? await topPropsToSelection(prefixes, vqItem)
            : makeDefaultSelection();
    }

    /**
     * @return {Promise<ComplexPropertySelection | null>}
     **/
    async function topPropsLinkSyncSelectionToDiagramSelection() {
        const elements = Interpreter.editor.getSelectedElements();
        const firstElement = Object.entries(elements)[0][1];
        if (!firstElement) throw new Error("No element can be found!");
        if (firstElement.type !== "Line") throw new Error("Found element is not a line!");

        const startId = firstElement?.startElementId;
        const endId = firstElement?.endElementId;

        const [startObj, endObj, linkObj, prefixes] = await Promise.all([
            createVQ_Element(startId),
            createVQ_Element(endId),
            createVQ_Element(firstElement._id),
            getPrefixes(),
        ]);

        if (!startObj) throw new Error("Start element could not be found!");
        if (!endObj) throw new Error("End element could not be found!");
        if (!linkObj) throw new Error("Link element could not be found!");

        const [startInfo, endInfo, linkName] = await Promise.all([
            topPropsToElementInfo(prefixes, startObj),
            topPropsToElementInfo(prefixes, endObj),
            linkObj
                .getName()
                .then(itemNameToPrefixedName)
                .then((name) => resolvePrefixedName(prefixes, name)),
        ]);

        if (!linkName) throw new Error("link name could not be found");

        // NOTE: The link keeps its place among the start element's object properties (or goes
        // last) and the end element's properties are added as paths through the link.
        const objectProps = startInfo.objectProps.includes(linkName)
              ? startInfo.objectProps
              : [...startInfo.objectProps, linkName];

        const builder = makeSelectionBuilder();
        builder.addTypeConstraint([], startInfo.types);
        for (const prop of startInfo.dataProps) builder.addProperty([prop]);
        for (const prop of objectProps) {
            if (prop === linkName) {
                builder.addElement([linkName], endInfo);
            } else {
                builder.addProperty([prop]);
            }
        }

        return builder.selection;
    }

    /**
     * @return {Promise<ComplexPropertySelection | null>}
     **/
    async function fromElementSyncSelectionToDiagramSelection() {
        const elements = Interpreter.editor.getSelectedElements();
        const firstKey = Object.keys(elements)[0];
        const vqItem = await createVQ_Element(firstKey);
        if (!vqItem) return null;

        const [prefixedClass, prefixes, fields] = await Promise.all([
            vqItem.getName().then(itemNameToPrefixedName),
            getPrefixes(),
            vqItem.getFields()
            // NOTE: adding type to .catch return value because otherwise the resulting type will be
            // a union with never[] that causes useless errors.
                  .catch(() => /** @type {Awaited<ReturnType<(typeof vqItem.getFields)>>} */ ([])),
        ]);



        /** @type {{label: string, value: string}[]} */
        const newProperties = fields.flatMap(({ exp }) => {
            const maybeValue = resolvePrefixedName(prefixes, exp);
            return maybeValue ? ({ value: maybeValue, label: exp,  }) : [];
        });

        const newClass = resolvePrefixedName(prefixes, prefixedClass);

        const builder = makeSelectionBuilder();
        builder.addElement([], {
            types: newClass ? [newClass] : [],
            dataProps: newProperties.map(({ value }) => value),
            objectProps: [],
        });
        return builder.selection;
    }

    useEffect(() => {
      /** @param {ModalRequestEventPayload} payload */
      const cb = (payload) => {syncSelectionToDiagramSelection(payload)};

      queryGeneratorModalRequest.subscribe(cb);
      return () => {
        queryGeneratorModalRequest.unsubscribe(cb)
      };
    }, [setSelection]);
}

/**
 * @param {ComplexPropertySelection} selection
 *
 * @return {Promise<string>}
 **/
async function selectionToQuery(selection) {
    const query = formatQuery(selection).query;

    const prefixInfo = (await getPrefixes().then((it) => Object.entries(it)))
          .map(([prefix, uri]) => ({ prefix, uri }));

    const res = reorderOptional(rewriteQueryWithPrefixes({ query, prefixInfo }));

    return res;
}

/**
 * @param {ComplexPropertySelection} selection
 **/
async function executeFromSelection(selection) {
    const queryToWrap = await selectionToQuery(selection);

    setEditorText(queryToWrap);

    Template.GenerateComplexTableQueryForm.hideModal();

    Interpreter.customExtensionPoints.ExecuteSPARQL_from_text(queryToWrap);
}

export function QueryGeneratorView() {
    const [selection, setSelection] = useState(makeDefaultSelection);

    useSyncWithDiagram(setSelection);

    async function onCreateClick() {
        const queryToWrap = await selectionToQuery(selection);

        setEditorText(queryToWrap);
        switchToEditorTab();

        Template.GenerateComplexTableQueryForm.hideModal();
    }

    function onExecuteClick() {
        executeFromSelection(selection);
    }

    function H1({ style, ...props }) {
        return createElement(
            "h1",
            {
                style: {
                    fontSize: `${16 * 1.5}px`,
                    fontWeight: "bold",
                    marginTop: `${16 * 0.5}px`,
                    ...(style ?? {}),
                },
                ...props,
            },
        );
    }

    return createElement(
        "div",
        {
            style: {
                display: "flex",
                flexDirection: "column",
                gap: rem(0.5),
                fontSize: rem(1.0),
            },
        },
        createElement(H1, {}, "Property Selection"),
        createElement(
            ComplexPropertySelector,
            {
                selection,
                onSelectionChange: setSelection,
                suggestionsFetcher: fetchSuggestions,
            },
        ),
        createElement(
            "div",
            { style: { display: "flex", gap: "8px" } },
            createElement(
                Button,
                {
                    onClick: onCreateClick,
                    style: {
                        width: "fit-content",
                    },
                },
                "SPARQL Query",
            ),
            createElement(
                Button,
                {
                    onClick: onExecuteClick,
                    style: {
                        width: "fit-content",
                    },
                },
                "Show Data",
            ),
        ),
    );
}

Template.GenerateComplexTableQueryForm.onRendered(function () {
  modalElement = this.$(".modal");
  /** @type {HTMLElement} */
  const domEl = modalElement.get(0);
  const mountRoot = domEl.getElementsByClassName("modal-body").item(0);
  if (!mountRoot) {
    console.error("Could not find .modal-body to mount!");
    return;
  }

  initReactComponents(mountRoot, createElement(QueryGeneratorView));
});

function tryShowingModal() {
    if (!modalElement) return;
    modalElement.modal("show");
}

/**
 * @param {ComplexPropertySelection} selection
 */
function executeFromSelectionWithDefaults(selection) {
    executeFromSelection(selection);
}

Interpreter.customMethods({
    GenerateComplexTableQueryDSS: async function() {
      queryGeneratorModalRequest.emit({ autofillStrategy: "topProps" });
      tryShowingModal();
    },
    GenerateComplexTableQueryDSSAuto: async function() {
      queryGeneratorModalRequest.emit({
          autofillStrategy: "topProps",
          onAutoFillCompletion: executeFromSelectionWithDefaults,
      });
    },
    // NOTE: Named "normal" because the arrow looks ordinary
    GenerateComplexTableQueryLinkNormal: async function() {
        queryGeneratorModalRequest.emit({ autofillStrategy: "linkTopProps" });
        tryShowingModal();
    },
    GenerateComplexTableQueryLinkNormalAuto: async function() {
        queryGeneratorModalRequest.emit({
            autofillStrategy: "linkTopProps",
            onAutoFillCompletion: executeFromSelectionWithDefaults,
        });
    },
    GenerateComplexTableQuery: async function() {
      queryGeneratorModalRequest.emit({ autofillStrategy: "fromElement" });
      tryShowingModal();
    },
})

Template.GenerateComplexTableQueryForm.hideModal = function () {
    modalElement?.modal("hide");
};

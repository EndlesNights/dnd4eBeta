import { d20Roll, damageRoll, getAttackRollBonus } from "../helpers/dice.mjs";
import { DND4E } from "../config.mjs";
import * as utils from "../utils/utils.mjs";
import * as macros from "../helpers/macros.mjs";
import AbilityUseDialog from "../applications/apps/ability-use-dialog.mjs";
import BaseDocumentMixin from "./base-document-mixin.mjs";
import Roll4e from "../rolls/roll.mjs";
import SourceField from "../data/fields/source-field.mjs";

/**
 * @import Actor4e from "../documents/actor.mjs";
 */

/**
 * Override and extend the basic :class:`Item` implementation
 */
export default class Item4e extends BaseDocumentMixin(foundry.documents.Item) {

	/** @inheritdoc */
	async _preUpdate(changed, options, user) {
		await super._preUpdate(changed, options, user);

		if (foundry.utils.hasProperty(changed, "system.equipped") && (changed.system.equipped !== this.system.equipped)) {
			if (this.actor && changed.system.equipped && this.system.itemPowers) {
				const powerIds = [];
				for (const powerId of this.system.itemPowers) {
					const powerData = (await fromUuid(powerId)).toObject();
					foundry.utils.setProperty(powerData, "flags.dnd4e.originItem", this.uuid);
					foundry.utils.setProperty(powerData, "flags.dnd4e.sourceId", powerId);

					const [power] = await this.actor.createEmbeddedDocuments("Item", [powerData]);
					powerIds.push(power.id);
				}
				foundry.utils.setProperty(changed, "flags.dnd4e.concreteItemPowerIds", powerIds);
			} else if (this.getFlag("dnd4e", "concreteItemPowerIds")?.length) {
				const powerIdsToDelete = this.getFlag("dnd4e", "concreteItemPowerIds").filter(id => this.actor?.items.some(i => i.id === id));
				for (const powerId of powerIdsToDelete) {
					const powerToDelete = this.actor?.items.get(powerId);
					await powerToDelete.setFlag("dnd4e", "isUnequipping", true);
				}
				await this.actor?.deleteEmbeddedDocuments("Item", powerIdsToDelete);
				foundry.utils.setProperty(changed, "flags.dnd4e.concreteItemPowerIds", _del);
			}
		}

		if (foundry.utils.hasProperty(changed, "system.itemPowers")) {
			const changedPowerSourceIds = this.system.itemPowers.symmetricDifference(new Set(changed.system.itemPowers));
			if (this.system.itemPowers.intersection(changedPowerSourceIds).size) {
				const powerIdsToDelete = Array.from(this.actor?.items || []).filter(i => (i.getFlag("dnd4e", "originItem") === this.uuid) && changedPowerSourceIds.has(i.getFlag("dnd4e", "sourceId"))).map(i => i.id);
				for (const powerId of powerIdsToDelete) {
					const powerToDelete = this.actor?.items.get(powerId);
					await powerToDelete.setFlag("dnd4e", "deletingFromOrigin", true);
				}
				await this.actor?.deleteEmbeddedDocuments("Item", powerIdsToDelete);
			} else if (this.actor && this.system.equipped) {
				const powerIds = [];
				for (const powerId of changedPowerSourceIds) {
					const powerData = (await fromUuid(powerId)).toObject();
					foundry.utils.setProperty(powerData, "flags.dnd4e.originItem", this.uuid);
					foundry.utils.setProperty(powerData, "flags.dnd4e.sourceId", powerId);

					const [power] = await this.actor.createEmbeddedDocuments("Item", [powerData]);
					powerIds.push(power.id);
				}
				const newPowerIds = this.getFlag("dnd4e", "concreteItemPowerIds")?.concat(powerIds) ?? powerIds;
				foundry.utils.setProperty(changed, "flags.dnd4e.concreteItemPowerIds", newPowerIds);
			}
		}

		if (foundry.utils.hasProperty(changed, "system.container")) {
			options.formerContainer = (await this.container)?.uuid;
		}

		// Check for implement weapon type and set weapon implement property to true
		if ((this.type === "weapon") && (changed.system?.weaponType === "implement")) {
			foundry.utils.setProperty(changed, "system.properties.imp", true);
		}

		if (this.system.type === "consumable") {
			const system = this.system;
			// does it have an old damage expression
			if (system.damage.parts?.length > 0) {
				utils.debugLog("DnD4e: Updating an obsolete consumable that somehow still had a parts roll");
				// ok so need to fix it
				if (system.damage.parts.map(d => [...d.type].join(",")).includes("healing") && !changed.system.hit?.healFormula) {
					foundry.utils.setProperty(changed, "system.hit.healFormula", system.damage.parts[0].formula);
					foundry.utils.setProperty(changed, "system.hit.isHealing", true);
				}
				foundry.utils.setProperty(changed, "system.damage.parts", []);
				// non healing damage expressions didn't work anyway
			}
			if (system.oldConsumableNeedsUpdate === true) {
				utils.debugLog("DnD4e: Updating an obsolete consumable");
				foundry.utils.setProperty(changed, "system.damage.parts", []);
				foundry.utils.setProperty(changed, "system.hit.healFormula", system.hit.healFormula);
				foundry.utils.setProperty(changed, "system.hit.isHealing", system.hit.isHealing);
				delete system.oldConsumableNeedsUpdate;
			}
		}

		if (this.system.type === "ritual") {
			const system = this.system;
			if (system.oldRitualNeedsUpdating === true) {
				utils.debugLog("DnD4e: Updating an obsolete ritual");
				foundry.utils.setProperty(changed, "system.formula", "@attribute");
				delete system.oldRitualNeedsUpdating;
			}
		}

    if (this.system?.range && this.system?.consumableType != "ammo") {
      // Unset invalid values if required weapon cannot have a range
      if (['implement','none'].includes(changed.system?.weaponType)) {
        if (this.system.range.useWeapon) foundry.utils.setProperty(changed, "system.range.useWeapon", false);
        if (this.system.range?.form === 'weapon') foundry.utils.setProperty(changed,'system.range.form', null);
      } else if ((changed.system?.range?.form === 'weapon') && (this.system.range.useWeapon !== true)) {
        // Otherwise, ensure range.useWeapon to true if range.form is weapon
        foundry.utils.setProperty(changed,'system.range.useWeapon', true);
      }      
      // Reset range.form if it becomes invalidated by range.origin change
      if ((changed.system?.range?.origin) && (!CONFIG.DND4E.rangeOrigin[changed.system.range.origin].valid.includes(this.system.range.form))) {
        const newForm = changed.system.range.origin === 'personal' ? '' : CONFIG.DND4E.rangeOrigin[changed.system.range.origin].valid[0];
        foundry.utils.setProperty(changed, "system.range.form", newForm);
      }
      // Set region size automatically if requested
      if (changed.system?.regionTemplates) {
        for (const regionTemplate of changed.system.regionTemplates) {
          regionTemplate.auto = regionTemplate.type == 'auto';
          if (regionTemplate.auto) {
            if(!['close','area'].includes(this.system.range.origin) || !['burst','blast','wall'].includes(this.system.range.form)) {
              regionTemplate.auto = false;
              const msg = _loc('DND4EUI.RegionTemplates.AutoFail');
              ui.notifications.error(msg, { console: false });
              return;
            } else {
              regionTemplate.type = `${this.system.range.origin}${this.system.range.form}`;
              regionTemplate.size = this.system.range.area;
            }
          }
        }
      }
      
      // Horrible thing to prevent nested Set properties getting wiped on submit. There's got to be a better way. Actually there probably is but I bet it's pseudodocuments, so this is still infinitely more attainable for me >3>; - Fox
      if (this.system?.regionTemplates && !changed.system?.regionTemplates) changed.system.regionTemplates = this.system.regionTemplates;
      for (const [i, regionTemplate] of changed.system.regionTemplates.entries()) {
        if (regionTemplate?.behaviours.length === 0) {
          if (this.system.regionTemplates[i]?.behaviours){
            regionTemplate.behaviours = new Set([ ...this.system.regionTemplates[i].behaviours ]);
          } else {
            regionTemplate.behaviours = new Set([]);
          }
        }
      }
      
      if ((changed.system?.range?.form || changed.system?.range?.origin || changed.system?.range?.size) && this.system?.regionTemplates) {
        for (const [i, regionTemplate] of this.system.regionTemplates.entries()) {
          if (regionTemplate.auto) {
            if(!['close','area'].includes(changed?.system?.range?.origin) || !['burst','blast','wall'].includes(changed?.system?.range?.form) || (!changed?.system?.range?.form && !this.system.range.area)) {
              changed.system.regionTemplates[i].auto = false;
              changed.system.regionTemplates[i].type = 'closeburst';
              ui.notifications.warn(_loc('DND4EUI.RegionTemplates.AutoReset'), { console: false });
              changed.system.regionTemplates[i].size = 1;
            } else {
              if (changed?.system?.range?.form ||changed?.system?.range?.origin) changed.system.regionTemplates[i].type = `${changed?.system?.range?.origin || this.system.range.origin}${changed?.system?.range?.form || this.system.range.form}`;
              if (changed?.system?.range?.area) changed.system.regionTemplates[i].size = changed.system.range.area;
            }
          }
        }
      }
    }
	}

	async _preDelete(options, user) {
		await super._preDelete(options, user);
		if (this.getFlag("dnd4e", "concreteItemPowerIds")?.length) {
			const powerIdsToDelete = this.getFlag("dnd4e", "concreteItemPowerIds").filter(id => this.actor?.items.some(i => i.id === id));
			await this.actor?.deleteEmbeddedDocuments("Item", powerIdsToDelete);
		}
		const originItem = fromUuidSync(this.getFlag("dnd4e", "originItem"));
		if (originItem) {
			const sourceId = this.getFlag("dnd4e", "sourceId");
			const isUnequipping = this.getFlag("dnd4e", "isUnequipping");
			const isDeletingFromOrigin = this.getFlag("dnd4e", "deletingFromOrigin");
			if (sourceId && !isUnequipping && !isDeletingFromOrigin) {
				await originItem.update({ "system.itemPowers": Array.from(originItem.system.itemPowers).filter(id => id !== sourceId) });
			}
		}
	}

	get preparedMaxUses() {
		const system = this.system;
		if (!system.uses?.max) return null;
		let max = system.uses.max;

		// If this is an owned item and the max is not numeric, we need to calculate it
		if (this.isOwned && !Number.isNumeric(max)) {
			if (this.actor?.system === undefined) return null;
			max = utils.evaluateFormula(max, this.actor?.getRollData(), { strict: true, contextName: "preparedMaxUses" });
			if (!max) return null;
		}
		return Math.round(Number(max));
	}

	/** @inheritdoc */
	async _preCreate(data, options, user) {
		await super._preCreate(data, options, user);

		this._onCreationName(data);
		this.updateSource({ "system.identifier": utils.createIdentifier(this) });

		if (!this.isEmbedded) return;
		const isNPC = this.parent.isNPC;
		let updates;
		switch (data.type) {
			case "equipment":
				updates = this._onCreateOwnedEquipment(data, isNPC);
				break;
			case "weapon":
				updates = this._onCreateOwnedWeapon(data, isNPC);
				break;
		}
		if (updates) {
			//utils.debugLog(updates);
			return this.updateSource(updates);
		}
	}

	/* -------------------------------------------- */

	static migrateData(data) {
		super.migrateData(data);
		this.#migrateOldFeatures(data);
		this.#migrateIdentifier(data);
		return data;
	}

	/* -------------------------------------------- */

	/**
	 * Migrate source data from old feat-types to feature type
	 * @param {Object} data	The source data from which to migrate, mutated here
	 */
	static #migrateOldFeatures(data) {
		const sourceType = data.type;
		if (!(["classFeats", "feat", "raceFeats", "pathFeats", "destinyFeats"].includes(sourceType))) return;
		foundry.utils.setProperty(data, "flags.dnd4e.migrateType", true);
		data.type = "feature";
		data.system ??= {};
		switch (sourceType) {
			case "classFeats":
				data.system.featureType = "class";
				delete data.system.class;
				delete data.system.hitFistLevel;
				delete data.system.surgePerDay;
				delete data.system.skills;
				delete data.system.def;
				delete data.system.proficiencies;
				break;
			case "feat":
				data.system.featureType = "feat";
				delete data.system.recharge;
				break;
			case "raceFeats":
				data.system.featureType = "race";
				break;
			case "pathFeats":
				data.system.featureType = "path";
				break;
			case "destinyFeats":
				data.system.featureType = "destiny";
				break;
			default:
				data.system.featureType = "other";
		}

		data.system.level ??= "";
		data.system.requirements ??= "";
		data.system.featureSource = "";
		data.system.featureGroup = "";
		data.system.auraSize = "";
		data.system.effectType = {};
		data.system.damageType = {};
		data.system.keywordsCustom = "";

		// Remove obsolete properties
		delete data.system.activation;
		delete data.system.duration;
		delete data.system.target;
		delete data.system.range;
		delete data.system.uses;
		delete data.system.consume;
	}

	/* -------------------------------------------- */

	/**
	 * Add an identifer if one doesn't already exist
	 * @param {Object} data	The source data from which to migrate, mutated here
	 */
	static #migrateIdentifier(data) {
		if (data.name && !("identifier" in data.system)) {
			data.system.identifier = utils.formatIdentifier(data.name);
		}
	}

	/* -------------------------------------------- */

	/**
	 * Pre-creation logic for setting up name of Items.
	 *
	 * @param {Object} data       Data for the newly created item.
	 */
	_onCreationName(data) {
		if (data.system) return;

		const labeltype = _loc("DOCUMENT.Item");
		const defaultLabel = _loc("DOCUMENT.New", { type: labeltype });
		const regexPattern = `${defaultLabel} \\(\\d+\\)`;
		const regex = new RegExp(regexPattern, "g");

		if ((data.name !== defaultLabel) && !regex.test(data.name)) return;

		const updates = {};
		let count = 0;
		this.collection.forEach((item) => {
			if (item.type == this.type) count++;
		});

		let newName = _loc("DND4E.ItemNew", { type: data.type.capitalize() });
		if (count) newName += ` (${count + 1})`;
		updates["name"] = newName;
		this.updateSource(updates);
	}

	/**
	 * Determine default artwork based on the provided item data.
	 * @param {ItemData} itemData  The source item data.
	 * @returns {{img: string}}    Candidate item image.
	 */
	/** @inheritdoc */
	static getDefaultArtwork(itemData) {
		const defaultArtwork = CONFIG.DND4E.defaultArtwork.Item[itemData.type];
		if (defaultArtwork) {
			return { img: defaultArtwork };
		}
		return super.getDefaultArtwork(itemData);
	}

	/* -------------------------------------------- */

	/**
	 * Pre-creation logic for the automatic configuration of owned equipment type Items.
	 *
	 * @param {Object} data       Data for the newly created item.
	 * @param {boolean} isNPC     Is this actor an NPC?
	 * @returns {Object}          Updates to apply to the item data.
	 * @private
	 */
	_onCreateOwnedEquipment(data, isNPC) {
		if (isNPC) {
			const updates = {};
			if (!foundry.utils.hasProperty(data, "system.equipped")) updates["system.equipped"] = true;
			return updates;
		}
	}

	/* -------------------------------------------- */

	/**
	 * Pre-creation logic for the automatic configuration of owned weapon type Items.
	 * @param {Object} data       Data for the newly created item.
	 * @param {boolean} isNPC     Is this actor an NPC?
	 * @returns {Object}          Updates to apply to the item data.
	 * @private
	 */

	_onCreateOwnedWeapon(data, isNPC) {
		if (isNPC) {
			const updates = {};
			if (!foundry.utils.hasProperty(data, "system.equipped")) updates["system.equipped"] = true;
			return updates;
		}
	}

	/* -------------------------------------------- */
	/*  Item Properties                             */
	/* -------------------------------------------- */

	/**
	 * Determine which ability score modifier is used by this item
	 * @type {string|null}
	 */
	get abilityMod() {
		const itemData = this.system;
		if (!("ability" in itemData)) return null;

		// Case 1 - defined directly by the item
		if (itemData.ability) return itemData.ability;

		// Case 2 - inferred from a parent actor
		else if (this.actor) {
			const actorData = this.actor?.system;

			// Weapons
			if (this.type === "weapon") {
				const wt = itemData.weaponType;

				// Melee weapons - Str or Dex if Finesse (PHB pg. 147)
				if (["simpleM", "martialM"].includes(wt)) {
					if (itemData.properties.fin === true) { // Finesse weapons
						return (actorData.abilities["dex"].mod >= actorData.abilities["str"].mod) ? "dex" : "str";
					}
					return "str";
				}

				// Ranged weapons - Dex (PH p.194)
				else if (["simpleR", "martialR"].includes(wt)) return "dex";
			}

			// Spells - Use Actor spellcasting modifier
			// else if (this.type === "spell") return actorData.attributes.spellcasting || "int";

			// Tools - default to Intelligence
			// else if (this.type === "tool") return "int";

			return "str";
		}

		// Case 3 - unknown
		return null;
	}

	/* -------------------------------------------- */

	/**
	 * Is the item's actor proficient with the item?
	 * @type {boolean}
	 */
	get isActorProficient() {
		if (!this.actor) return false;
		if (this.actor?.type === "npc") return true; // Assume the NPC is proficient with all their stuff.
		if (this.actor?.type !== "Player Character") return false;

		switch (this.system.proficient) {
			case "yes":
				return true;
			case "no":
				return false;
			case "auto":
				switch (this.type) {
					case "equipment":
						if (this.system.armour?.type === "armour") { // Armor
							return this.actor?.system.details.armourProf.value.has(this.system.armourBaseType) ?? this.actor?.system.details.armourProf.custom.split(";").includes(this.system.armourBaseTypeCustom);
						} else if (this.system.armour?.type === "arms") { // Shield
							return this.actor?.system.details.armourProf.value.has(this.system.shieldBaseType) ?? this.actor?.system.details.armourProf.custom.split(";").includes(this.system.shieldBaseTypeCustom);
						} else {
							return false;
						}
					case "weapon":
						switch (this.system.weaponType) {
							case "simpleM":
							case "militaryM":
							case "superiorM":
							case "simpleR":
							case "militaryR":
							case "superiorR":
							case "siegeM":
							case "siegeR":
								return (this.actor?.system.details.weaponProf.value.has(this.system.weaponType) || this.actor?.system.details.weaponProf.value.has(this.system.weaponBaseType)) ?? this.actor?.system.details.weaponProf.custom.split(";").includes(this.system.weaponBaseTypeCustom);
							case "implement":
								return (this.actor?.system.details.implementProf.value.has(this.system.weaponType) || this.actor?.system.details.implementProf.value.has(this.system.weaponBaseType)) ?? this.actor?.system.details.implementProf.custom.split(";").includes(this.system.weaponBaseTypeCustom);
							case "naturalM":
							case "naturalR":
								return true;
							case "improvM":
							case "improvR":
							case "improv":
							case "other":
								return false;
						}
						break;
					default:
						return true; // Arbitrary default, but true just felt like the better user experience.
				}
				break;
			default:
				return false;
		}
		return false;
	}

	/* -------------------------------------------- */

	/**
	 * Is the item's actor proficient with the item as an implement?
	 * @type {boolean}
	 */
	get isActorImplementProficient() {
		if (!this.actor) return false;
		if (this.actor?.isNPC) return true; // Assume the NPC is proficient with all their stuff.
		if (!(this.actor?.isCharacter)) return false;
		if (this.type !== "weapon") return false;
		if (this.system.weaponType === "implement") return this.isActorProficient;
		return this.system.proficientI;
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item implement an attack roll as part of its usage
	 * @type {boolean}
	 */
	get hasAttack() {
		return this.system.attack?.isAttack;
		// return ["mwak", "rwak", "msak", "rsak"].includes(this.system.actionType);
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item implement a damage roll as part of its usage
	 * @type {boolean}
	 */
	get hasDamage() {
		if (!this.type === "power") return false; //curently only powers will deal damage or make attacks
		return this.system.hit?.isDamage;
	}

	/* -------------------------------------------- */
	/**
	 * Does the Item implement a heal roll as part of its usage
	 * @type {boolean}
	 */
	get hasHealing() {
		if ((this.type === "power") || (this.type === "consumable")) {
			return this.system.hit?.isHealing;
		}
		return false; //curently only powers will deal damage or make attacks

	}
	/* -------------------------------------------- */

	/**
	 * Does the Item have an effect line as part of its usage
	 * @type {boolean}
	 */
	get hasEffect() {
		if (!this.type === "power") return false; //curently only powers have effects
		return !!this.system.effect?.detail;
	}

	/* -------------------------------------------- */

	/**
	 * Does the item provide an amount of healing instead of conventional damage?
	 * @returns {boolean}
	 */
	get isHealing() {
		return (this.system.actionType === "heal") && this.system.damage.parts.length;
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item implement a saving throw as part of its usage
	 * @type {boolean}
	 */
	get hasSave() {
		return !!(this.system.save && this.system.save.ability);
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item have a target
	 * @type {boolean}
	 */
	get hasTarget() {
		return !["none", ""].includes(this.system.target);
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item have an area of effect target
	 * @type {boolean}
	 */
	get hasAreaTarget() {
		return ["burst", "blast", "wall"].includes(this.system.range?.form) || !!(this.system.effectType?.aura && this.system.auraSize);
	}

	/* -------------------------------------------- */

	/**
	 * Does the Item have an area of effect target
	 * @type {boolean}
	 */
	get useWeaponRange() {
		return this.system.range.useWeapon;
	}

	/* -------------------------------------------- */

	/**
	 * Should this item's active effects be suppressed.
	 * @type {boolean}
	 */
	get areEffectsSuppressed() {
		if (this.type === "power") return true;

		const requireEquipped = (this.type !== "consumable") || ["trinket"].includes(
			this.system.consumableType);
		if (requireEquipped && (this.system.equipped === false)) return true;

		return this.system.attunement === CONFIG.DND4E.attunementTypes.REQUIRED;
	}

	/* -------------------------------------------- */

	/**
	 * A flag for whether this Item is limited in it's ability to be used by charges or by recharge.
	 * @type {boolean}
	 */
	get hasLimitedUses() {
		let chg = this.system.recharge || {};
		let uses = this.system.uses || {};
		return !!chg.value || (!!uses.per && (this.preparedMaxUses > 0));
	}

	/* --------------------------------------------- */
	/**
	 * Returns an object with official and custom keywords
	 * @type {string}
	 */
	get keywords() {
		//Not all items can have keywords
		try {
			if (!("damageType" in this.system) && !("effectType" in this.system) && !this.system?.keywordsCustom) return { system: {}, custom: {}, string: "" };

			const keysRef = { ...CONFIG.DND4E.damageTypes, ...CONFIG.DND4E.effectTypes, ...CONFIG.DND4E.powerSource };
			//This will need a revisit when we make keywords customisable, as duplicate property names can cause false negatives. For now, it's just bloody poison causing trouble again.
			const autoKeys = { ...this.system?.damageType, ...this.system?.effectType };
			if (this.system?.effectType?.poison || this.system?.damageType?.poison) autoKeys.poison = true;

			const systemKeywords = Object.keys(keysRef).filter(k => autoKeys[k]) || [];
			if (this.system?.powersource) systemKeywords.push(this.system.powersource);
			if (this.system?.secondPowersource) systemKeywords.push(this.system.secondPowersource);
			const customString = this.system.keywordsCustom || "";
			const customKeywords = customString ? customString.split(";") : [];

			let keywordLabels = [];
			if (systemKeywords) systemKeywords.forEach((e) => keywordLabels.push(keysRef[e]));
			keywordLabels = [...keywordLabels, ...customKeywords];
			let keywordString = keywordLabels.join(", ");

			return { system: systemKeywords, custom: customKeywords, string: keywordString };
		} catch(e) {
			console.error("System or item error: Failed to gather keywords correctly."); return { system: {}, custom: {}, string: "" };
		}
	}

	get identifier() {
		return this.system.identifier || utils.createIdentifier(this);
	}

	/* -------------------------------------------- */
	/*	Data Preparation							              */
	/* -------------------------------------------- */

	/**
	 * Augment the basic Item data model with additional dynamic data.
	 */
	/** @inheritdoc */
	prepareData() {
		super.prepareData();
    
		// Get the Item's data
		const itemData = this;
		const system = this.system;   
    
		// Item labels have been moved to their own function, and now run during sheet/card setup. Only logic that isn't strictly for lables remains here.
    
		if (itemData.type === "weapon") {
      if (["simpleM","militaryM","superiorM","improvM","siegeM","naturalM"].includes(system?.weaponType)){
        system.rangeType = "melee";
      } else if (	["simpleR","militaryR","superiorR","improvR","siegeR","naturalR"].includes(system?.weaponType)){
        system.rangeType = "ranged";
      } else {
        system.rangeType = "";
      }
      if(system.rangeType === "ranged" || system?.properties.thv || system?.properties.tlg){
        system.isRanged = true;
      } else {
        system.isRanged = false;
      }
    }
    
		if (itemData.type === "power") {
      //If an aura power has no specified size, infer its size from area
      if (system.effectType.aura && !system?.auraSize) system.auraSize = system?.range.area || 0;
    }

		if (this.isOwned) {
			system.preparedMaxUses = this.preparedMaxUses;
		}

		itemData.system.isOnCooldown = this.isOnCooldown();
	}

	/** @inheritdoc */
	prepareDerivedData() {
		super.prepareDerivedData();
		SourceField.prepareData.call(this.system.source);
	}

	/* -------------------------------------------- */

	getDamageType() {
		if ((this.type == "power") && this.actor) {
			const weapon = utils.getWeaponUse(this.system, this.actor);
			if (weapon && (!Array.from(Object.entries(this.system.damageType)).filter((d) => d[1]).length || weapon.system.damageTypeOverride)) {
				this.system.damageTypeOverride = true;
				this.system.weaponDamageType = weapon.system.damageType;
				this.system.weaponSourceName = weapon.name;
				return weapon.system.damageType;
			} else {
				this.system.damageTypeOverride = false;
			}
		}
		return this.system.damageType;
	}

	/* -------------------------------------------- */
	/**
   * Compute capacity information for this container.
   * @returns {Promise<Item4eCapacityDescriptor>}
   */
	async _computeEncumbrance() {

		const { value, type } = this.system.capacity;
		const context = { max: value ?? Infinity };
		if (type === "weight") {
			context.value = (await this.contentsWeight).toNearest(0.01);
			context.units = _loc("DND4E.AbbreviationLbs");
		} else {
			context.value = (await this.contentsCount).toNearest(0.01);
			context.units = _loc("DND4E.ItemContainerCapacityItems");
		}
		// context.pct = Math.clamp(context.max ? (context.value / context.max) * 100 : 0, 0, 100);

		//set ppc Percentage Base Carry-Capasity
		context.pbc = Math.clamp(context.value / context.max * 100, 0, 99.7);
		//set ppc Percentage Encumbranced Capasity
		context.pec = Math.clamp(context.value / (context.max) * 100 - 100, 1, 99.7);

		context.encumbered = context.value > context.max;

		return context;

	}

	/* -------------------------------------------- */

	/**
	 * Roll the item to Chat, creating a chat card which contains follow up attack or damage roll options
	 * @param {boolean} [configureDialog]     Display a configuration dialog for the item roll, if applicable?
	 * @param {string} [messageMode]             The roll display mode with which to display (or not) the card
	 * @param {boolean} [createMessage]       Whether to automatically create a chat message (if true) or simply return
	 *                                        the prepared chat message data (if false).
	 * @returns {Promise}
	 */
	async roll({ configureDialog = true, messageMode = null, createMessage = true, variance = {} } = {}) {
		//console.debug(variance);
		const rollData = this.getRollData({ variance });

		const subMacro = this.system.macros.find((m) => m.enabled && (m.launchOrder === "sub"));
		if (subMacro) {
			await macros.executeMacro(this, subMacro);
			return;
		}
		for (const macro of this.system.macros.filter((m) => m.enabled && ["both", "pre"].includes(m.launchOrder))) {
			await macros.executeMacro(this, macro);
		}
		const cardData = await (async () => {
			if (((this.type === "power") || (this.type === "consumable")) && this.system.autoGenChatPowerCard) {
				let attackBonus = null;
				const rollData = this.getRollData({ variance });
				if (this.hasAttack) {
					attackBonus = await this.getAttackBonus({ variance: variance });
				}
				let cardString = utils.preparePowerCardData(await this.getChatData({}, variance), rollData, attackBonus);
				return cardString;
			} else {
				return null;
			}
		})();

		// Basic template rendering data
		const token = this.actor?.token;
		const templateData = {
			actor: this.actor,
			tokenId: token ? token.uuid : null,
			effects: this.effects.size ? this.effects : false,
			item: this,
			system: await this.getChatData({}, variance),
			labels: this.labels,
			hasAttack: this.hasAttack,
			isHealing: this.isHealing,
			isPower: this.type === "power",
			hasDamage: this.hasDamage,
			hasHealing: this.hasHealing,
			hasEffect: this.hasEffect,
			cardData: cardData,
			hasSave: this.hasSave,
			hasAreaTarget: this.hasAreaTarget,
			isRoll: true,
		};

		// Set up html div for effect Tool Tips
		if (this.effects.size) {
			for (const e of this.effects) {
				if (e.description) {
					const enrichedDescription = await foundry.applications.ux.TextEditor.implementation.enrichHTML(e.description, { rollData: { ...rollData, ...{ effect: { name: e.name } } } });
					e.descriptionToolTip = `<div class="effect-tooltip" >${enrichedDescription}</div>`;
				}
			}
		}

		/*// For feature items, optionally show an ability usage dialog
		// @FoxLee Looks like obsolete 5e stuff, but could it be repurposed for modal powers?
		if (this.type === "feat") {
			let configured = await this._rollFeature(configureDialog);
			if ( configured === false ) return;
		}*/
		//else
		if (this.type === "consumable") {
			let configured = await this._rollConsumable(configureDialog);
			if (configured === false) return;
		}

		// For items which consume a resource, handle that here
		const allowed = await this._handleResourceConsumption({ isCard: true, isAttack: false }, this.system);
		if (allowed === false) return;

		// Render the chat card template
		let templateType = "item";
		if (["tool", "ritual"].includes(this.type)) {
			templateType = this.type;
			templateData.abilityCheck = utils.byString(this.system.attribute.replace(".mod", ".label").replace(".total", ".label"), this.actor?.system);
		}
		const template = `systems/dnd4e/templates/chat/${templateType}-card.hbs`;
		let html = await foundry.applications.handlebars.renderTemplate(template, templateData);

		if (["power", "consumable"].includes(templateData.item.type)) {
			html = html.replace("ability-usage--", `ability-usage--${templateData.system.useType}`);
			if (game.settings.get("dnd4e", "autoApplyEffects")) {
				if (typeof this.parent === "string") {
					const attacker = await fromUuid(this.parent);
					utils.applyEffectsToTokens(this.effects, [attacker.token], "self", attacker);
					utils.applyEffectsToTargets(this.effects, attacker);
				} else {
					utils.applyEffectsToTokens(this.effects, [this.parent.token], "self", this.parent);
					utils.applyEffectsToTargets(this.effects, this.parent);
				}
			}
		}
		else if (["weapon", "equipment", "backpack", "tool", "loot"].includes(templateData.item.type)) {
			html = html.replace("ability-usage--", "ability-usage--item");
		} else {
			html = html.replace("ability-usage--", "ability-usage--other");
		}

		// Basic chat message data
		const chatData = {
			user: game.user.id,
			style: CONST.CHAT_MESSAGE_STYLES.OTHER,
			content: html,
			speaker: {
				actor: this.actor?.id,
				token: this.actor?.token,
				alias: this.actor?.name,
			},
			flags: {
				core: { canPopout: true },
			},
		};

		// In case the Item was destroyed or tweaked in the process of rolling - embed the item data in the chat message
		chatData.flags["dnd4e.itemData"] = templateData.item;
		chatData.flags["dnd4e.itemUuid"] = templateData.item.uuid;
		chatData.flags["dnd4e.actorUuid"] = templateData.actor.uuid;

		// Embed variance in the chat message, so buttons can be aware of it
		if (variance) {
			chatData.flags["dnd4e.variance"] = variance;
		}

		// Toggle default message mode
		messageMode = messageMode || game.settings.get("core", "messageMode");
		if (["gm", "blind"].includes(messageMode)) chatData["whisper"] = ChatMessage.getWhisperRecipients("GM");
		if (messageMode === "blind") chatData["blind"] = true;

		// Create the chat message
		if (createMessage) {

			if (this.type === "power") {
				Hooks.callAll("dnd4e.usePower", this, ChatMessage.getSpeaker({ actor: this.actor }));
			}

			ChatMessage.create(chatData);

			for (const macro of this.system.macros.filter((m) => m.enabled && ["both", "post"].includes(m.launchOrder))) {
				await macros.executeMacro(this, macro);
			}
		}
		else return chatData;
	}

	/**
	 * Post the item to chat without triggering macros, effect transfer, resource consumption etc.,
	 * @returns {Promise}
	 */
	async toChat() {
		const rollData = this.getRollData();
		const chatData = await this.getChatData();

		const cardData = await (async () => {
			if (((this.type === "power") || (this.type === "consumable")) && this.system.autoGenChatPowerCard) {
				let cardString = utils.preparePowerCardData(await this.getChatData(), rollData);
				const enrichedCardString = await foundry.applications.ux.TextEditor.implementation.enrichHTML(cardString, {
					relativeTo: this.actor,
					rollData,
				});
				return enrichedCardString;
			} else {
				return null;
			}
		})();

		// Basic template rendering data
		const token = this.actor?.token;
		const templateData = {
			actor: this.actor,
			tokenId: token ? token.uuid : null,
			item: this,
			system: chatData,
			labels: this.labels,
			hasAttack: this.hasAttack,
			isHealing: this.isHealing,
			isPower: this.type === "power",
			hasDamage: this.hasDamage,
			hasHealing: this.hasHealing,
			hasEffect: this.hasEffect,
			cardData: cardData,
			hasSave: this.hasSave,
			hasAreaTarget: this.hasAreaTarget,
			isRoll: false,
		};

		// Render the chat card template
		let templateType = "item";
		if (["tool", "ritual"].includes(this.type)) {
			templateType = this.type;
			templateData.abilityCheck = utils.byString(this.system.attribute.replace(".mod", ".label").replace(".total", ".label"), this.actor?.system);
		}
		const template = `systems/dnd4e/templates/chat/${templateType}-card.hbs`;
		let html = await foundry.applications.handlebars.renderTemplate(template, templateData);

		if (["power", "consumable"].includes(templateData.item.type)) {
			html = html.replace("ability-usage--", `ability-usage--${templateData.system.useType}`);
		}
		else if (["weapon", "equipment", "backpack", "tool", "loot"].includes(templateData.item.type)) {
			html = html.replace("ability-usage--", "ability-usage--item");
		} else {
			html = html.replace("ability-usage--", "ability-usage--other");
		}

		// Basic chat message data
		const chatConfig = {
			user: game.user.id,
			style: CONST.CHAT_MESSAGE_STYLES.OTHER,
			content: html,
			speaker: {
				actor: this.actor?.id,
				token: this.actor?.token,
				alias: this.actor?.name,
			},
			flags: {
				core: { canPopout: true },
			},
		};

		// Create the chat message
		ChatMessage.create(chatConfig);
	}

	/* -------------------------------------------- */

	/**
	 * For items which consume a resource, handle the consumption of that resource when the item is used.
	 * There are four types of ability consumptions which are handled:
	 * 1. Ammunition (on attack rolls)
	 * 2. Attributes (on card usage)
	 * 3. Materials (on card usage)
	 * 4. Item Charges (on card usage)
	 *
	 * @param {boolean} isCard      Is the item card being played?
	 * @param {boolean} isAttack    Is an attack roll being made?
	 * @returns {Promise<boolean>}   Can the item card or attack roll be allowed to proceed?
	 * @private
	 */
	async _handleResourceConsumption({ isCard = false, isAttack = false } = {}, itemData) {
		// const itemData = this.system;

		const consume = itemData.consume || {};
		//console.debug(consume);
		if (!consume.type) return true;
		const actor = this.actor;
		const typeLabel = CONFIG.DND4E.abilityConsumptionTypes[consume.type].label;
		const amount = parseInt(consume.amount) || (parseInt(consume.amount) === 0) ? parseInt(consume.amount) : 1;

		// Only handle certain types for certain actions
		if (((consume.type === "ammo") && !isAttack) || ((consume.type !== "ammo") && !isCard)) return true;

		// No consumed target set
		if (!consume.target) {
			ui.notifications.warn(_loc("DND4E.ConsumeWarningNoResource", { name: this.name, type: typeLabel }));
			return false;
		}

		// Identify the consumed resource and its quantity
		let consumed = null;
		let quantity = 0;
		switch (consume.type) {
			case "resource":
			case "attribute":
			case "currency":
			case "ritualcomp":
				consumed = foundry.utils.getProperty(actor, consume.target);
				quantity = consumed || 0;
				break;
			case "ammo":
				consumed = utils.getAmmoUse(itemData, actor);
				quantity = consumed ? consumed.system.quantity : 0;
				break;
			case "material":
				consumed = actor.items.get(consume.target);
				quantity = consumed ? consumed.system.quantity : 0;
				break;
			case "charges":
				consumed = actor.items.get(consume.target);
				quantity = consumed ? consumed.system.uses.value : 0;
				break;
		}

		// Verify that the consumed resource is available
		if ([null, undefined].includes(consumed)) {
			ui.notifications.warn(_loc("DND4E.ConsumeWarningNoSource", { name: this.name, type: typeLabel }));
			return false;
		}
		let remaining = quantity - amount;
		if (remaining < 0) {
			ui.notifications.warn(_loc("DND4E.ConsumeWarningNoQuantity", { name: this.name, type: typeLabel }));
			return false;
		}

		// Update the consumed resource
		switch (consume.type) {
			case "attribute":
			case "resource":
			case "currency":
			case "ritualcomp":
				await this.actor?.update({ [consume.target]: `${remaining}` });
				break;
			case "ammo":
			case "material":
				await consumed.update({ "system.quantity": remaining });
				break;
			case "charges":
				await consumed.update({ "system.uses.value": remaining });
		}
		return true;
	}

	/* -------------------------------------------- */

	/**
	 * Additional rolling steps when rolling a feat-type item
	 * @private
	 * @returns {boolean} whether the roll should be prevented
	 */
	async _rollFeature(configureDialog) {
		if (this.type !== "feature") throw new Error("Wrong Item type");

		// Configure whether to consume a limited use or to place a template
		const charge = this.system.recharge;
		const uses = this.system.uses;

		let usesCharges = !!uses.per && (this.preparedMaxUses > 0);
		let placeTemplate = false;
		let consume = charge.value || usesCharges;

		// Determine whether the feat uses charges
		configureDialog = configureDialog && (consume || this.hasAreaTarget);
		if (configureDialog) {
			const usage = await AbilityUseDialog.create(this);
			if (usage === null) return false;
			consume = Boolean(usage.get("consumeUse"));
			placeTemplate = Boolean(usage.get("placeTemplate"));
		}

		// Update Item data
		const current = foundry.utils.getProperty(this, "system.uses.value") || 0;
		if (consume && charge.value) {
			if (!charge.charged) {
				ui.notifications.warn(_loc("DND4E.ItemNoUses", { name: this.name }));
				return false;
			}
			else await this.update({ "system.recharge.charged": false });
		}
		else if (consume && usesCharges) {
			if (uses.value <= 0) {
				ui.notifications.warn(_loc("DND4E.ItemNoUses", { name: this.name }));
				return false;
			}
			await this.update({ "system.uses.value": Math.max(current - 1, 0) });
		}

		// Maybe initiate template placement workflow
		if (this.hasAreaTarget && placeTemplate) {
			if (this.owner && this.owner.sheet) this.owner.sheet.minimize();
			await this.placeTemplate();
		}
		return true;
	}

	/* -------------------------------------------- */
	/*  Chat Cards								                	*/
	/* -------------------------------------------- */

	/**
	 * Prepare an object of chat data used to display a card for the Item in the chat log
	 * @param {Object} htmlOptions    Options used by the TextEditor.enrichHTML function
	 * @returns {Object}               An object of chat data to render
	 */
	async getChatData(htmlOptions = {}, variance = {}) {
		const data = foundry.utils.duplicate(this.system);
		const labels = await this.getLabels();
    //console.debug(this);
    data.rangeDisplay = await this.getRangeDisplay();
    //console.debug(data);
		htmlOptions.rollData = this.getRollData();

		// Item type specific properties
		const props = [];
		const fn = this[`_${this.type}ChatData`];
		if (fn) fn.bind(this)(data, labels, props);

		// Proficiencies
		if (["light", "heavy"].includes(this.system.armour?.subtype) || (this.type === "weapon")) {
			if (this.isActorProficient) {
				props.push(`<li class="proficiency">${_loc("DND4E.Proficient")}</li>`);
			} else {
				props.push(`<li class="proficiency negative">${_loc("DND4E.NotProficient")}</li>`);
			}
		}

		// Equippables
		if (("equipped" in data) && ["equipment", "weapon", "container"].includes(this.type)) {
			if (data?.equipped) {
				props.push(`<li class="equipped">${_loc("DND4E.Equipped")}</li>`);
			} else {
				props.push(`<li class="equipped negative">${_loc("DND4E.Unequipped")}</li>`);
			}
		}

		// Ability activation properties
		if ("activation" in data) {
			if (labels?.activation) props.push(`<li class="activation">${labels.activation} ${data.activation.condition}</li>`);
			if (labels?.attribute) props.push(`<li class="attribute">${labels.attribute}</li>`);
			if (labels?.target) props.push(`<li class="target">${labels.target}</li>`);
			if (data.isRanged && labels?.range) props.push(`<li class="range">${_loc("DND4E.Range")}: ${labels.range}</li>`);
			if (labels?.castTime) props.push(`<li class="cast-time">${labels.castTime}</li>`);
			if (labels?.duration) props.push(`<li class="duration">${labels.duration}</li>`);
			if (labels?.component) props.push(`<li class="components">${labels.component}</li>`);
			if (labels?.componentCost) props.push(`<li class="component-cost">${labels.componentCost}</li>`);
			if (labels?.damageTypes) props.push(`<li class="keywords damage">${labels.damageTypes}</li>`);
			if (labels?.effectType) props.push(`<li class="keyword effect">${labels.effectType}</li>`);
		}

		// Filter properties and return
		data.properties = props.filter(p => !!p);

		//console.debug(variance);

		//Temporary states from special usage
		data.isCharge = variance?.isCharge || false;
		data.isOpp = variance?.isOpp || false;

		return data;
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for equipment type items
	 * @private
	 */
	_equipmentChatData(data, labels, props) {
		if (labels?.type) props.push(`<li class="equipment-type">${labels.type}</li>`);
		if (labels?.armour) props.push(`<li class="amour-bonus">${labels.armour}</li>`);
		if (labels?.fort) props.push(`<li class="fort-bonus">${labels.fort}</li>`);
		if (labels?.ref) props.push(`<li class="ref-bonus">${labels.ref}</li>`);
		if (labels?.wil) props.push(`<li class="will-bonus">${labels.wil}</li>`);
		if (labels?.move) props.push(`<li class="move-penalty">${labels.move}</li>`);
		if (labels?.check) props.push(`<li class="check-penalty">${labels.check}</li>`);
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for weapon type items
	 * @private
	 */
	_weaponChatData(data, labels, props) {
		props.push(`<li class="weapon-type">${_loc(CONFIG.DND4E.weaponTypes[data.weaponType])}</li>`);

		if ((data.weaponHand == "hMain") || (data.weaponHand == "hOff")) {
			props.push(`<li class="hands">${_loc("DND4E.1H")}</li>`);
		} else if (data.weaponHand == "hTwo") {
			props.push(`<li class="hands">${_loc("DND4E.2H")}</li>`);
		}

		for (const [key, value] of Object.entries(labels)) {
			if (key.startsWith("prop") || key.startsWith("type")) props.push(`<li class="${key}">${value}</li>`);
		}
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for consumable type items
	 * @private
	 */
	_consumableChatData(data, labels, props) {
		if (data.preparedMaxUses != 0) {
			props.push(
				`<li class="consumable-type">${CONFIG.DND4E.consumableTypes[data.consumableType].label}</li>`,
				`<li class="consumable-type">${data.uses.value}/${data.preparedMaxUses} ${_loc("DND4E.Charges")}</li>`,
			);
		}
		data.hasCharges = data.uses.value >= 0;
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for tool type items
	 * @private
	 */
	_toolChatData(data, labels, props) {
		props.push(
			`<li class="check">${CONFIG.DND4E.abilities[data.ability] || ""}${CONFIG.DND4E.skills[data.ability]?.label || ""}</li>`,
			// CONFIG.DND4E.proficiencyLevels[data.proficient || 0]
		);
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for tool type items
	 * @private
	 */
	_lootChatData(data, labels, props) {
		if (data?.weight) props.push(`<li class="weight">${data.weight} ${_loc("DND4E.AbbreviationLbs")}</li>`);
		if (data?.price) props.push(`<li class="price">${data.price} ${_loc("DND4E.GP")}</li>`);
	}

	/* -------------------------------------------- */

	/**
	 * Render a chat card for Spell type data
	 * @returns {Object}
	 * @private
	 */
	_spellChatData(data, labels, props) {
		if (labels?.level) props.push(`<li class="level">${labels.level}</li>`);
		if (labels?.components) props.push(`<li class="level">${labels.components} ${labels.materials || ""}`);
	}

	/* -------------------------------------------- */

	/**
	 * Prepare chat card data for items of the "Feature" type
	 * @private
	 */
	_featureChatData(data, labels, props) {
		for (const [key, value] of Object.entries(labels)) {
			props.push(`<li class="${key}">${value}</li>`);
		}
	}

	/**
	 * Prepare chat card data for items of the "Power" type
	 * @private
	 */
	_powerChatData(data, labels, props) {
		for (const [key, value] of Object.entries(labels)) {
			props.push(`<li class="${key}">${value}</li>`);
		}
	}

	/* -------------------------------------------- */
	/*  Item Rolls - Attack, Damage, Saves, Checks  */
	/* -------------------------------------------- */

	/**
	 * Place an attack roll using an item (weapon, feat, power, or equipment)
	 * Rely upon the d20Roll logic for the core implementation
	 *
	 * @param {Object} options        Roll options which are configured and provided to the d20Roll function
	 * @returns {Promise<Roll|null>}   A Promise which resolves to the created Roll instance
	 */
	async rollAttack(options = {}) {
		const itemData = this.getRollData({ variance: options.variance }).item;
		const actorData = this.actor;
		options.bonuses = foundry.utils.deepClone(Roll4e.DEFAULT_OPTIONS.bonuses);
		// find details on the weapon being used, if any.   This is null if no weapon is being used.
		// itemData.weaponUse = 2nd dropdown - default/none/weapon
		// itemData.weaponType = first dropdown: melee/ranged/implement/none etc...
		//console.debug(options);
		const weaponUse = utils.getWeaponUse(itemData, this.actor);
		const weaponData = weaponUse?.getRollData().item;
		const weaponAmmo = weaponUse ? utils.getAmmoUse(weaponData, this.actor) : null;
		const powerAmmo = utils.getAmmoUse(itemData, this.actor) || null;

		if (utils.lacksRequiredWeaponEquipped(itemData, weaponUse)) {
			ui.notifications.error(_loc("DND4E.LackRequiredWeapon"));
			return null;
		}

		if (!this.hasAttack) {
			ui.notifications.error("DND4EUI.NOTIFICATIONS.cantAttack");
			return null;
		}

		// let title = `${this.name} - ${_loc("DND4E.AttackRoll")}`;
		let title = `${_loc("DND4E.AttackRoll")}: ${this.name}`;
		let flavor = title;

		//weapon attack roll check
		if (weaponUse) {
			title += ` - ${weaponUse.name}`;
			flavor += `<br />${weaponUse.name}`;
		}

		//Defence targeted is now printed per-target
		/*if(itemData.attack.def) {
			flavor += ` ${_loc("DND4E.VS")} <strong>${itemData.attack.def.toUpperCase() }</strong>`;
		}*/

		if (game.user.targets.size) {
			options.attackedDef = itemData.attack.def;
		}

		const rollData = this.getRollData({ variance: options?.variance });

		rollData.isAttackRoll = true;
		rollData.commonAttackBonuses = actorData.system.commonAttackBonuses;
		rollData["ammo"] = 0; // because ammo is added to by weapon use multiple clicks of the button will add it higher

		// Define Roll bonuses
		const parts = [];
		const partsExpressionReplacements = [];
		if (itemData.attack.formula) {
			parts.push(Roll.replaceFormulaData(itemData.attack.formula, rollData));
			partsExpressionReplacements.push({ value: itemData.attack.formula, target: parts[0] });
			// add the substitutions that were used in the expression to the data object for later
			options.formulaInnerData = utils.getDataObject(itemData.attack.formula, actorData.getRollData());
		}

		const handlePowerAndWeaponAmmoBonuses = (onHasBonus, ammo, consumable, resourceType) => {
			if (consumable?.type === "ammo") {
				if (utils.isNonEmpty(consumable.target) && utils.isNonEmpty(consumable.amount))
				{
					//const ammo = this.actor?.items.get(consumable.target);
					if (ammo) {
						const ammoCount = ammo.system.quantity;
						if (ammoCount && (ammoCount - consumable.amount >= 0)) {
							let ammoBonus = ammo.system.attackBonus;
							if (ammoBonus) {
								onHasBonus(ammo, ammoBonus);
							}
						}
						else {
							ui.notifications.warn(_loc("DND4EUI.NOTIFICATIONS.ammoInsufficient",
								{ resourceType, ammoCount, target: ammo.name, quantity: consumable.amount }));
						}
					}
					else {
						ui.notifications.warn(_loc("DND4EUI.NOTIFICATIONS.ammoMissing",
							{ resourceType, target: consumable.target }));
					}
				}
				else {
					if (!utils.isNonEmpty(consumable.target)) {
						ui.notifications.warn(_loc("DND4EUI.NOTIFICATIONS.ammoUntyped",
							{ resourceType, target: consumable.target, quantity: consumable.amount }));
					}
					if (!utils.isNonEmpty(consumable.quantity)) {
						ui.notifications.warn(_loc("DND4EUI.NOTIFICATIONS.ammoUncounted",
							{ resourceType, target: consumable.target, quantity: consumable.amount }));
					}
				}
			}
		};

		// Ammunition Bonus from power.
		delete this._ammo;
		const powerHasAmmoWithBonus = (powerAmmo, ammoBonus) => {
			parts.push("@ammo");
			rollData["ammo"] = ammoBonus;
			title += ` [${powerAmmo.name}]`;
			this._ammo = powerAmmo;
		};
		handlePowerAndWeaponAmmoBonuses(powerHasAmmoWithBonus, powerAmmo, itemData.consume, "power");

		// Ammunition Bonus from weapon.
		if (weaponAmmo) {
			delete weaponUse._ammo;
			const weaponHasAmmoWithBonus = (weaponAmmo, ammoBonus) => {
				if (parts[parts.length - 1] !== "@ammo") parts.push("@ammo");
				rollData["ammo"] ? rollData["ammo"] += ammoBonus : rollData["ammo"] = ammoBonus;
				title += ` [${weaponAmmo.name}]`;
				weaponUse._ammo = weaponAmmo;
			};
			handlePowerAndWeaponAmmoBonuses(weaponHasAmmoWithBonus, weaponAmmo, weaponUse.system.consume, "weapon used by the power");
		}

		await utils.applyEffects(rollData, actorData, itemData, weaponData, "attack", null, null, options);

		// Compose roll options
		const rollConfig = {
			parts,
			partsExpressionReplacements,
			actor: this.actor,
			item: this,
			weaponUse: weaponUse,
			data: rollData,
			title,
			flavor,
			event: options.event,
			speaker: ChatMessage.getSpeaker({ actor: this.actor }),
			dialogOptions: {
				width: 400,
				top: options.event ? options.event.clientY - 80 : null,
				left: window.innerWidth - 710,
			},
			isAttackRoll: true,
			isCharge: options?.variance?.isCharge || false,
			isOpp: options?.variance?.isOpp || false,
			messageData: { flags: { dnd4e: { roll: { type: "attack", itemId: this.id } } } },
			options,
		};

		//Prevent actor with all its items getting embedded
		const parentID = this.actor?.uuid;
		rollConfig.options.parent = parentID;

		if (["power", "consumable"].includes(this.type)) {
			rollConfig.options.powerEffects = this.effects;
		}

		// // Expanded weapon critical threshold
		if (weaponUse) {
			rollConfig.critical = itemData.weaponType === "implement" ? weaponUse.system.critRangeImp : weaponUse.system.critRange;
		}
		// Invoke the d20 roll helper
		const roll = await d20Roll(null, rollConfig);
		if (roll === false) return null;

		// Handle resource consumption if the attack roll was made
		const allowed = await (
			this._handleResourceConsumption({ isCard: false, isAttack: true }, this.system),
			weaponUse ? this._handleResourceConsumption({ isCard: false, isAttack: true }, this.actor?.items.get(weaponUse.id).system) : true
		// itemData.weaponUse? this.actor?.items.get(itemData.weaponUse)
		);
		if (allowed === false) return null;

		await utils.endEffects(this.actor, ["attack"]);
		return roll;
	}

	async getAttackBonus(options = {}) {
		if (!this.hasAttack) return;

		options.bonuses = foundry.utils.deepClone(Roll4e.DEFAULT_OPTIONS.bonuses);

		const itemData = this.getRollData({ variance: options.variance }).item;
		const actorData = this.actor;
		const weaponUse = utils.getWeaponUse(itemData, this.actor);
		const weaponData = weaponUse?.getRollData().item;

		if (utils.lacksRequiredWeaponEquipped(itemData, weaponUse)) return;

		const powerAmmo = utils.getAmmoUse(itemData, this.actor) || null;
		const weaponAmmo = weaponUse ? utils.getAmmoUse(weaponData, this.actor) : null;

		const rollData = this.getRollData(options);

		rollData.isAttackRoll = true;
		rollData.commonAttackBonuses = actorData.system.commonAttackBonuses;
		//console.debug(rollData.commonAttackBonuses);
		rollData["ammo"] = 0;

		// Define Roll bonuses
		const parts = [];
		const partsExpressionReplacements = [];
		if (itemData.attack.formula) {
			parts.push(Roll.replaceFormulaData(itemData.attack.formula, rollData));
			partsExpressionReplacements.push({ value: itemData.attack.formula, target: parts[0] });
			// add the substitutions that were used in the expression to the data object for later
			options.formulaInnerData = utils.getDataObject(itemData.attack.formula, actorData.getRollData());
		}

		const handlePowerAndWeaponAmmoBonuses = (onHasBonus, ammo, consumable, resourceType) => {
			if (ammo) {
				//console.debug(ammo);
				if (utils.isNonEmpty(ammo.id) && utils.isNonEmpty(consumable.amount))
				{
					//const ammo = this.actor?.items.get(consumable.target);
					const ammoCount = ammo.system.quantity;
					if (ammoCount && (ammoCount - consumable.amount >= 0)) {
						let ammoBonus = ammo.system.attack.formula;
						if (ammoBonus) {
							onHasBonus(ammo, ammoBonus);
						}
					}
				}
			}
		};

		// Ammunition Bonus from power.
		delete this._ammo;
		const powerHasAmmoWithBonus = (powerAmmo, ammoBonus) => {
			parts.push("@ammo");
			rollData["ammo"] = ammoBonus;
			this._ammo = powerAmmo;
		};
		handlePowerAndWeaponAmmoBonuses(powerHasAmmoWithBonus, powerAmmo, itemData.consume, "power");

		// Ammunition Bonus from weapon.
		if (weaponUse) {
			delete weaponUse._ammo;
			const weaponHasAmmoWithBonus = (weaponAmmo, ammoBonus) => {
				if (parts[parts.length - 1] !== "@ammo") parts.push("@ammo");
				rollData["ammo"] ? rollData["ammo"] += ammoBonus : rollData["ammo"] = ammoBonus;
				weaponUse._ammo = weaponAmmo;
			};
			handlePowerAndWeaponAmmoBonuses(weaponHasAmmoWithBonus, weaponAmmo, weaponUse.system.consume, "weapon used by the power");
		}
		await utils.applyEffects(rollData, actorData, itemData, weaponData, "attack", null, null, options);

		// Compose roll options
		const rollConfig = {
			parts,
			partsExpressionReplacements,
			data: rollData,
			options,
		};

		if (["power", "consumable"].includes(this.type)) {
			rollConfig.options.powerEffects = this.effects;
			rollConfig.options.parent = this.parent;
		}

		// Get the bonus
		const bonus = getAttackRollBonus(rollConfig);

		return bonus;
	}
	/* -------------------------------------------------- */
  
  /**
   * Interpret power/consumable range for display purposes
   * @param {string|number} range
   * @param {CharacterData} actorData
   * @returns {number}
   */
	async getRangeDisplay() {
    const system = this.system;
    
    if ( !("range" in system && system?.consumableType != "ammo" && system?.range?.origin) ) return null;
    
		const C = CONFIG.DND4E;
		const actorData = this.actor?.getRollData();
    const weaponUse = this.actor ? utils.getWeaponUse(system, this.actor) : null;
		let rangeData = { 
      originString: C.rangeOrigin[system.range.origin].label,
      originStringAbbr: C.rangeOrigin[system.range.origin].abbr,
      formString: system.range?.form ? C.rangeForm[system.range.form].label : '',
      formStringAbbr: system.range?.form ? C.rangeForm[system.range.form].abbr : '',
      valueString: system.range?.value || '',
      rangeText: '',
      rangeTextShort: ''
    };
    
    if (system.range?.useWeapon) {
      if (weaponUse != null) {
        rangeData.valueString = weaponUse.system?.range?.value || '';
        if (weaponUse.system?.range?.long) {
          rangeData.valueString += `/${weaponUse.system.range.long}`;
        } else {
          if (weaponUse.system.properties.rch) {
            rangeData.valueString = " 2";
          } else {
            rangeData.valueString = " 1";
          }
        }
        rangeData.originString = weaponUse.system.isRanged ? _loc("DND4E.RANGE.Ranged") : _loc("DND4E.RANGE.Melee");
        rangeData.originStringAbbr = weaponUse.system.isRanged ? _loc("DND4E.RANGE.ABBR.Ranged") : _loc("DND4E.RANGE.ABBR.Melee");
        rangeData.rangeText = _loc("DND4E.RANGE.DISPLAY.SingleValue", { origin: rangeData.originString, value: rangeData.valueString });
        rangeData.rangeTextShort = _loc("DND4E.RANGE.DISPLAY.SingleValue", { origin: rangeData.originStringAbbr, value: rangeData.valueString });
      } else {
        rangeData.rangeText = _loc("DND4E.RANGE.DISPLAY.SingleWeapon", { origin: rangeData.originString, form: rangeData.formString });
        rangeData.rangeTextShort = _loc("DND4E.RANGE.DISPLAY.SingleWeapon", { origin: rangeData.originStringAbbr, form: rangeData.formStringAbbr });
      }
    } else if (system.range.origin == 'area') {
      let shortRange = system.range?.value || "";
      let longRange = system.range?.long || "";
      if (this.actor && shortRange) {
        shortRange = utils.evaluateFormula(shortRange, actorData, { strict: true, contextName: "shortRange" });
      }
      rangeData.valueString = shortRange;
      if (longRange) {
        if (this.actor) {
          longRange = utils.evaluateFormula(longRange, actorData, { strict: true, contextName: "longRange" });
        }
        rangeData.valueString += `/${longRange}`;
      }
      rangeData.rangeText = _loc("DND4E.RANGE.DISPLAY.Area", { form: rangeData.formString, area: system.range?.area || '', range: rangeData.valueString });
      rangeData.rangeTextShort = _loc("DND4E.RANGE.DISPLAY.ABBR.Area", { form: rangeData.formStringAbbr, area: system.range?.area || '', range: rangeData.valueString });
      rangeData.areaString = system.range?.area || '';
    } else if (system.range.origin == 'close') {
      rangeData.rangeText = _loc("DND4E.RANGE.DISPLAY.Close", { form: rangeData.formString, range: system.range?.area });
      rangeData.rangeTextShort = _loc("DND4E.RANGE.DISPLAY.ABBR.Close", { form: rangeData.formStringAbbr, range: system.range?.area });
    } else {
      rangeData.rangeText = `${rangeData.originString} ${rangeData.formString}`;
      rangeData.rangeTextShort =`${rangeData.originStringAbbr} ${rangeData.formStringAbbr}`;
    }
    
    rangeData.rangeHTML = rangeData.rangeText.replace(rangeData.originString,`<span class="origin">${rangeData.originString}</span>`).replace(rangeData.formString,`<span class="form">${rangeData.formString}</span>`);
    if (rangeData?.areaString) {
      rangeData.rangeHTML = rangeData.rangeHTML.replace(rangeData.areaString,`<span class="area">${rangeData.areaString}</span>`);
      const withinRegex = new RegExp(`(${_loc("DND4E.RANGE.Within")} *)(\\d+)`, 'gi');
      rangeData.rangeHTML = rangeData.rangeHTML.replace(withinRegex,"<span class=\"within\">$1</span><span class=\"distance\">$2</span>");      
    } else if (rangeData?.valueString) {
      rangeData.rangeHTML = rangeData.rangeHTML.replace(rangeData.valueString,`<span class="distance">${rangeData.valueString}</span>`);
    }

		return rangeData;
	}

  /**
   * Generate "property" type labels for item sheet and power card
   * @param {string|number} range
   * @param {CharacterData} actorData
   * @returns {number}
   */
  async getLabels() {
		// Get the Item's data
		const itemData = this;
		const system = itemData.system;
		const actorData = this.actor?.getRollData();
		const C = CONFIG.DND4E;
		const labels = {};
    
		// Feature Items
		if (itemData.type === "feature") {
			try {
				if (system?.auraSize) {
					labels.auraSize = `${_loc("DND4E.Aura")} ${system.auraSize}`;
				}
				if (system.featureType === "feat") {
					let tierName;
					if (system.level > 20) {
						tierName = _loc("DND4E.Tier.Epic");
					} else if (system.level > 10) {
						tierName = _loc("DND4E.Tier.Paragon");
					} else {
						tierName = _loc("DND4E.Tier.Heroic");
					}
					labels.tier = _loc("DND4E.Tier.TierName", { tier: tierName });
				}
				if (system?.featureSource) {
					labels.featureSource = `${system.featureSource} ${_loc("DND4E.Feature.Feature")}`;
				}
				if (system?.featureGroup) {
					labels.featureSet = `${system.featureGroup}`;
				}
				if (system?.requirements) {
					labels.PreReqs = `<strong>${_loc("DND4E.Prerequisite")}:</strong> ${system.requirements}`;
				}
			} catch(e) {
				console.error(`Item labels failed for feature: ${itemData.name}. Item data has been dumped to debug. ${e}`);
				console.debug(itemData);
			}
		}

		// Equipment Items
		else if (itemData.type === "equipment") {
			try {

				if (system?.armour?.enhance) {
					let enhString = `${_loc("DND4E.Enhancement")}<br />+${system.armour.enhance}`;
					if (system.armour.type === "armour") {
						enhString += ` ${_loc("DND4E.DefAC")}`;
					} else {
						enhString += ` ${_loc("DND4E.DefFort")}/${_loc("DND4E.DefRef")}/${_loc("DND4E.DefWil")}`;
					}
					labels.enh = enhString;
				}

				if (system.armour.type == "armour") {
					labels.armour = system.armour.ac ? `${system.armour.ac} ${_loc("DND4E.AC")}` : "";
					labels.fort = system.armour.fort ? `${system.armour.fort} ${_loc("DND4E.FORT")}` : "";
					labels.ref = system.armour.ref ? `${system.armour.ref} ${_loc("DND4E.REF")}` : "";
					labels.wil = system.armour.wil ? `${system.armour.wil} ${_loc("DND4E.WIL")}` : "";
					labels.move = system.armour.movePen ? `${_loc("DND4E.Speed")} ${system.armour.movePenValue}` : "";
					labels.check = system.armour.skillCheck ? `${_loc("DND4E.SkillACPAbbr")} ${system.armour.skillCheckValue}` : "";
					labels.type = system.armour.subtype != "" ? CONFIG.DND4E.equipmentTypesArmour[system.armour.subtype].label : "";
				} else {
					labels.type = ["", "other"].includes(system.armour.type) ? _loc("DND4E.EquipmentWondrousItem") : CONFIG.DND4E.equipmentTypes[system.armour.type].label;
				}

			} catch(e) {
				console.error(`Item labels failed for equipment: ${itemData.name}. Item data has been dumped to debug. ${e}`);
				console.debug(itemData);
			}
		}

		// Weapons
		else if (itemData.type === "weapon") {
			try {
				if (system.enhance != 0) {
					labels.enh = `${_loc("DND4E.Enhancement")}<br />+${system.enhance} ${_loc("DND4E.RollsAtkDmg")}`;
				}
				for (const [key, value] of Object.entries(system?.properties)) {
					if (value && !((key == "imp") && (system.weaponType == "implement"))) {
						const newKey = `props${key}`;
						labels[newKey] = _loc(CONFIG.DND4E.weaponProperties[key]);
					}
				}
				for (const [key, value] of Object.entries(system?.weaponGroup)) {
					if (value) {
						const newKey = `types${key}`;
						labels[newKey] = _loc(CONFIG.DND4E.weaponGroup[key]);
					}
				}
				if (system.implement != undefined) {
					for (const [key, value] of Object.entries(system?.implement)) {
						if (value) {
							const newKey = `types${key}`;
							labels[newKey] = _loc(CONFIG.DND4E.implement[key]);
						}
					}
				}
			} catch(e) {
				console.error(`Item labels failed for weapon: ${itemData.name}. Item data has been dumped to debug. ${e}`);
				console.debug(itemData);
			}
		}

		// Powers
		else if (itemData.type === "power") {
			try {
				//Summary Line
				let summaryText = "";

				if (system?.powersourceName && !["feat", "item", "inherent"].includes(system?.powerType)) {
					summaryText += system.powersourceName;
				} else if (system?.powerType && (system?.powerType != "inherent")) {
					summaryText += _loc(C.powerType[system.powerType]);
				}

				if (system?.powerSubtype && (system.powerSubtype != "other")) {
					summaryText += ` ${_loc(C.powerSubtype[system.powerSubtype])}`;
				} else if (["other"].includes(system?.powerSubtype)) {
					summaryText += ` ${_loc("DND4E.Power")}`;
				}

				if (system?.level) {
					summaryText += ` ${system.level}`;
				} else if (["race", "class"].includes(system?.powerType) && (system.powerSubtype != "feature")) {
					summaryText += ` ${_loc("DND4E.Feature.Feature")}`;
				} else if (["feature", "other"].includes(system?.powerType)) {
					summaryText += ` ${_loc("DND4E.Power")}`;
				}

				if (summaryText != "") labels.summary = summaryText;

				//Usage
				if (system.useType) labels.usage = _loc(C.powerUseType[system.useType]);

				//Source
				if (system?.powersource) labels.source = _loc(C.powerSource[system.powersource]);
				if (system?.secondPowersource) labels.source2 = _loc(C.powerSource[system.secondPowersource]);

				//Tool Used (Weapon/Implement)
				if (system?.weaponType === "implement") {
					labels.toolType = _loc("DND4E.WeaponPropertiesImp");
				} else if (["melee", "ranged", "meleeRanged"].includes(system?.weaponType)) {
					labels.toolType = _loc("DND4E.Weapon");
				} else if (system?.weaponType === "any") {
					const weaponUse = (itemData.actor ? utils.getWeaponUse(system, itemData.actor) : null);
					if (weaponUse != null) {
						if (weaponUse.system?.weaponType === "implement") {
							labels.toolType = _loc("DND4E.WeaponPropertiesImp");
						} else {
							labels.toolType = _loc("DND4E.Weapon");
						}
					} else if (system.range.useWeapon) {
						labels.toolType = _loc("DND4E.Weapon");
					}
				}
			} catch(e) {
				console.error(`Item labels failed for power: ${itemData.name}. Item data has been dumped to debug. ${e}`);
				console.debug(itemData);
			}
		}

		// Rituals
		if (itemData.type === "ritual") {
			if (system?.category) {
				try {
					labels.category = `<strong>${_loc("DND4E.Category")}:</strong> ${CONFIG.DND4E.ritualTypes[system.category].label}`;
				} catch(e) {
					console.error("Failed to get the category name for this ritual, probably due to an un-migrated item. Manually setting the category should fix this.");
				}
			}
			if (system.consume?.amount && system.consume?.type) {
				let resourceLabel;
				if (["ritualcomp", "currency"].includes(system.consume.type)) {
					const resourceTarget = system.consume.target.split(".")[2];
					if (system.consume?.type === "ritualcomp") {
						resourceLabel = DND4E.ritualComponents[resourceTarget];
					} else if (system.consume?.type === "currency") {
						resourceLabel = DND4E.currencies[resourceTarget];
					}
				}
				else if (system.consume?.type === "attribute") {
					const resourceTarget = system.consume.target.split(".")[1];

					if (DND4E.ritualComponents[resourceTarget]) {
						resourceLabel = DND4E.ritualComponents[resourceTarget];
					}
					else if (DND4E.currencyConversion[resourceTarget]) {
						resourceLabel = DND4E.currencies[resourceTarget];
					}
					else if (resourceTarget === "hp") {
						resourceLabel = _loc("DND4E.HP");
					}
					else if (resourceTarget === "surges") {
						resourceLabel = _loc("DND4E.HealingSurges");
					}
				}
				if (resourceLabel) {
					labels.component = `<strong>${_loc("DND4E.Component")}:</strong> ${resourceLabel} (${system.consume.amount})`;
				}
			}
			// Duration Label
			let dur = system.duration || {};
			if (["inst", "perm"].includes(dur.units)) dur.value = null;
			labels.duration = dur.value ? `<strong>${_loc("DND4E.Duration")}:</strong> ${[dur.value, C.timePeriods[dur.units]].filterJoin(" ")}` : null;

			// CastTime Label
			if (system.castTime) {
				let castTime = system.castTime || {};
				if (["inst", "perm"].includes(castTime.units)) castTime.value = null;
				labels.castTime = `<strong>${_loc("DND4E.CastTime")}:</strong> ${[castTime.value, C.timePeriods[castTime.units]].filterJoin(" ")}`;
			}
		}

		// fix old healing consumables to migrate them to the new structure
		else if (itemData.type === "consumable") {
			// does it have an old damage expression
			if (system.damage.parts?.length > 0) {
				if (system.damage.parts.map(d => [...d.type].join(",")).includes("healing") && !system.hit?.healFormula) {
					system.hit.healFormula = system.damage.parts[0].formula;
					system.hit.isHealing = true;
					system.damage.parts = [];
					system.oldConsumableNeedsUpdate = true;
					// don't unassign parts here because it will get permanently solved by the update statement
				}
				// non healing damage expressions didn't work anyway
			}
			if ((system.consumableType == "ammo") && system?.enhance) {
				labels.enh = `${_loc("DND4E.Enhancement")}<br />+${system.enhance} ${_loc("DND4E.RollsAtkDmg")}`;
			}
		}

		// Activated Items other than powers/features
		if (!["power", "feature"].includes(itemData.type) && (system?.consumableType != "ammo") && ("activation" in system && system?.activation?.type)) {

			// Target Label
			let tgt = system.target || {};
			if (["none", "touch", "self"].includes(tgt.units)) tgt.value = null;
			if (["none", "self"].includes(tgt.type)) {
				tgt.value = null;
				tgt.units = null;
			}
			labels.target = [tgt.value, C.distanceUnits[tgt.units], C.targetTypes[tgt.type]].filterJoin(" ");

			// Attribute Label
			if (system.attribute) {
				const attribute = system.attribute.split(".")[1];
				if (DND4E.abilities[attribute]) {
					labels.attribute = `<strong>${_loc("DND4E.Ability")}:</strong> ${_loc(DND4E.abilities[attribute])}`;
				}
				else if (DND4E.skills[attribute]) {
					labels.attribute = `<strong>${_loc("DND4E.Skill")}:</strong> ${DND4E.skills[attribute]?.label}`;
				}
			}

			// Recharge Label
			if (system.recharge?.value) {
				let chg = system.recharge || {};
				labels.recharge = `${_loc("DND4E.Recharge")} [${chg.value}${parseInt(chg.value) < 6 ? "+" : ""}]`;
			}
		}

		// Damage & Effect Type Keywords
		try {
			// DamageTypes
			if ("damageType" in system) {
				if (this.getDamageType()) {
					let damType = [];
					for (let [damage, d] of Object.entries(this.getDamageType())) {
						if (d && (damage !== "physical")) {
							damType.push(`${_loc(DND4E.damageTypes[damage])}`);
						}
					}
					if (damType.length) labels.damageTypes = damType.join(", ");
				}
			}
			//Effect Types
			if ("effectType" in system) {
				for (const [key, value] of Object.entries(system.effectType)) {
					if (value) {
						const labelKey = `kw${key}`;
						labels[labelKey] = `${_loc(C.effectTypes[key])}`;
					}
				}
			}
			//Custom Keywords
			if (system?.keywordsCustom) {
				const customKeys = system.keywordsCustom.split(";");
				customKeys.forEach((item) => {
					const labelKey = `kw${item}`;
					labels[labelKey] = item;
				});
			}
		} catch(e) {
			console.error(`Item labels failed for ${itemData.type}: ${itemData.name}. Item data has been dumped to debug. ${e}`);
			console.debug(itemData);
		}

    if(("activation" in system && system?.activation?.type) || system?.actionType){
      //Action
      if (system?.actionType) {
        labels.action = C.abilityActivationTypes[system.actionType].label;
      }      
    }

    if ("range" in system && system?.consumableType != "ammo" && system?.range?.origin) {
      try{
        const rangeDisplay = await this.getRangeDisplay();
        //console.debug(rangeDisplay);
        
        // Range label
        try {
          if (rangeDisplay) {
            if (rangeDisplay?.rangeText) labels.range = rangeDisplay.rangeText;
          }
        } catch(e) {
          console.error(`Item labels failed for ${itemData.type}: ${itemData.name}. Item data has been dumped to debug. ${e}`);
          console.debug(itemData);
        }
      } catch(e) {
        console.error(`Range data failed for ${itemData.type}: ${itemData.name}. Item data has been dumped to debug. ${e}`);
        console.debug(itemData);
      }
    }

		//console.debug(labels);
		return labels;    
  }

	/**
	 * Create a region template based on this ability's distance data.
	 * @param {RegionPlacementOptions} [options={}] Options to forward to canvas.regions.placeRegion.
   * @param {int} [regionIndex] Index for the region template; if null, we place the default targeting template (if an AoE), or return an error (if not AoE).
	 * @returns {Promise<RegionDocument>} The Region document that was placed or null if
	 *  - the placements of all shapes were skipped,
	 *  - the dismiss key was pressed,
	 *  - the game is paused and the user is not a GM, or
	 *  - the Region creation was rejected by preCreate.
	 */
	async placeTemplate(options = {}, regionIndex = null) {
    regionTemplate = {};
		if (regionIndex != null) {
      let msg = null;
      if (this.system.regionTemplates.length === 0) {
        msg = "This item has no region templates configured.";
      } else if (this.system.regionTemplates.length < regionIndex + 1) {
        msg = "This item has no region templates configured.";
      }
      if (msg) {
        ui.notifications.error(msg, { console: false });
        throw new Error(msg);
      } else {
        regionTemplate = this.system.regionTemplates[regionIndex];
        console.debug(regionTemplate);
      }
    } else {
      if (!this.hasAreaTarget) {
        const msg = "This item does not have an area target.";
        ui.notifications.error(msg, { console: false });
        throw new Error(msg);
      } else {
        regionTemplate.size = this.system.range.area;
        regionTemplate.type = `${this.system.range.origin}${this.system.range.form}`;
        regionTemplate.target = this.system.autoTarget;
      }
    }
    
		// Check if the region should move with the token
		if (regionTemplate.type === "aura" || regionTemplate?.attach) options.attachToToken ??= true;

		/** @type {TokenDocument4e} */
		const tokenInfo = this.actor?.token ?? this.actor?.getActiveTokens(true, true)[0];
		if (!tokenInfo) {
			const msg = "This item's actor does not have a token on the scene.";
			ui.notifications.error(msg, { console: false });
			throw new Error(msg);
		}
    
		const { type, count, ...shapeProperties } = CONFIG.DND4E.regionShape[regionTemplate.type];
		const shapeCount = typeof count === "string" ? this.system.range[count] : 1;

		const shapes = Array.fromRange(shapeCount).map(() => {
			const shapeData = { type, gridBased: true, x: 0, y: 0 };
			for (const [key, path] of Object.entries(shapeProperties)) {
				shapeData[key] = utils.evaluateFormula(this.system.range[path], this.actor?.getRollData(), { strict: true, contextName: "templateData" }) * canvas.dimensions.distancePixels;
			}
      switch (regionTemplate.type) {
        case "aura":
          shapeData.base = {
            hole: false,
            type: "token",
            x: 0,
            y: 0,
            width: tokenInfo.width,
            height: tokenInfo.width,
            shape: tokenInfo.shape,
          };
        case "closeburst":
          shapeData.base = {
            hole: !regionTemplate.autoTarget.includeSelf,
            type: "token",
            x: 0,
            y: 0,
            width: tokenInfo.width,
            height: tokenInfo.width,
            shape: tokenInfo.shape,
          };
          break;
        case "areaburst":
          shapeData.base = {
            hole: false,
            type: "rectangle",
            x: 0,
            y: 0,
            width: canvas.dimensions.distancePixels,
            height: canvas.dimensions.distancePixels,
            shape: "rectangle",
            anchorX: 0.5,
            anchorY: 0.5,
          };
          break;
        case "wall":
        case "closewall": 
        case "areawall": // Special wall handling since it's a bunch of 1 x 1 spots.
          shapeData.width ??= canvas.dimensions.distancePixels;
          shapeData.height ??= canvas.dimensions.distancePixels;
          break;
      }
			return shapeData;
		});

		const regionData = {
			shapes,
			name: regionTemplate?.label ? `${regionTemplate.label} (${this.name} - ${this.parent.name})` : `${this.name} (${this.parent.name})`,
			color: regionTemplate?.colour || game.user.color,
			levels: [canvas.level.id],
			highlightMode: "coverage",
			displayMeasurements: true,
			restriction: { enabled: true },
			visibility: CONST.REGION_VISIBILITY.ALWAYS,
			ownership: { [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER },
			flags: {
				["dnd4e"]: {
					item: this,
					origin: this.uuid,
					actorUuid: this.actor.uuid,
				},
			},
		};

		return canvas.regions.placeRegion(regionData, options);
	}

	/* -------------------------------------------- */

	/**
	 * Place a damage roll using an item (weapon, feat, spell, or equipment)
	 * Rely upon the damageRoll logic for the core implementation
	 *
	 * @returns {Promise<Roll>}   A Promise which resolves to the created Roll instance
	 */
	async rollDamage({ event, spellLevel = null, fastForward = undefined, variance = {} } = {}) {
		const itemData = this.getRollData({ variance }).item;
		const actorData = this.actor;
		const actorInnerData = this.actor?.system;
		const weaponUse = utils.getWeaponUse(itemData, this.actor);
		const weaponData = weaponUse?.getRollData().item;

		if (utils.lacksRequiredWeaponEquipped(itemData, weaponUse)) {
			ui.notifications.error(_loc("DND4E.LackRequiredWeapon"));
			return null;
		}

		const weaponAmmo = weaponUse ? utils.getAmmoUse(weaponData, actorData) : null;
		const powerAmmo = utils.getAmmoUse(itemData, actorData);

		if (!this.hasDamage) {
			ui.notifications.error(_loc("DND4EUI.NOTIFICATIONS.cantAttack"));
			return null;
		}

		// Get roll data
		const rollData = this.getRollData({ variance: variance });
		if (spellLevel) rollData.item.level = spellLevel;

		// Get message labels
		let title = `${this.name} - ${_loc("DND4E.DamageRoll")}`;
		let flavor = this.labels.damageTypes?.length ? `${title} (${this.labels.damageTypes})` : title;

		// Define Roll and add seconadry parts
		const returnDamageRollAndOptionalType = (damageRoll, damageType) => {
			if (damageType && (damageType !== _loc(CONFIG.DND4E.damageTypes.damage)) && (damageType !== _loc("DND4E.None"))) {
				return `(${damageRoll})[${damageType}]`;
			}
			else {
				return damageRoll;
			}

		};
		const options = { formulaInnerData: {}, divisors: { normal: { value: 1, reason: [] }, miss: { value: 1, reason: [] }, crit: { value: 1, reason: [] } }, bonuses: foundry.utils.deepClone(Roll4e.DEFAULT_OPTIONS.bonuses) };
		const secondaryPartsHelper = (formula, damageType) => {
			// store the values that were used to sub in any formulas
			options.formulaInnerData = foundry.utils.mergeObject(options.formulaInnerData, utils.getDataObject(formula, rollData));
			// convert formula and type into a single string of "substituted formula [type]"
			return returnDamageRollAndOptionalType(Roll.replaceFormulaData(formula, rollData), damageType);
		};
		const parts = itemData.damage.parts.map(d => secondaryPartsHelper(d.formula, [...d.type].join(",")));
		const partsMiss = itemData.damage.parts.map(d => secondaryPartsHelper(d.formula, [...d.type].join(",")));
		const partsCrit = itemData.damageCrit.parts.map(d => secondaryPartsHelper(d.formula, [...d.type].join(",")));

		// store the original expression formula that produced those formula
		const partsExpressionReplacements = parts.map(part => { return { target: part, value: "@pow2ndryDamage" };});
		const partsMissExpressionReplacement = partsMiss.map(part => { return { target: part, value: "@pow2ndryDamage" };});
		const partsCritExpressionReplacement = partsCrit.map(part => { return { target: part, value: "@pow2ndryCritDamage" };});

		// itemData.damageType
		let primaryDamage = "";
		const pD = [];

		if (this.getDamageType()) {
			for (let [damage, d] of Object.entries(this.getDamageType())) {
				if (d) {
					pD.push(damage);
					// primaryDamage += `${damage}`;
				}
			}
		}

		for (const actorItem of [...this.actor.items, ...this.actor.appliedEffects]) {
			for (const macro of actorItem.system.macros.filter((m) => m.enabled && (m.launchOrder === "preDamage"))) {
				const func = new Function("source", "item", "attacker", "config", macro.command);
				func(actorItem, this, this.actor, { parts, partsMiss, partsCrit, partsExpressionReplacements, partsMissExpressionReplacement, partsCritExpressionReplacement, damageTypes: pD, options });
			}
		}
		Hooks.callAll("dnd4e.preDamageRoll", this, this.actor, { parts, partsMiss, partsCrit, partsExpressionReplacements, partsMissExpressionReplacement, partsCritExpressionReplacement, damageTypes: pD, options });

		primaryDamage = pD.join(", ");

		let damageFormula = "";
		let missDamageFormula = "";
		let critDamageFormula = "";
		let damageFormulaExpression = "";
		let missDamageFormulaExpression = "";
		let critDamageFormulaExpression = "";
		//Add power damage into parts
		if (itemData.hit?.formula) {
			const formulaHelper = (formula) => {
				// store the values that were used to sub in any formulas
				options.formulaInnerData = foundry.utils.mergeObject(options.formulaInnerData, utils.getDataObject(formula, rollData));
				// convert formula and type into a single string of "substituted formula [type]"
				return Roll.replaceFormulaData(formula, rollData);
			};
			damageFormula = formulaHelper(itemData.hit.formula);
			missDamageFormula = formulaHelper(itemData.miss.formula);
			critDamageFormula = formulaHelper(itemData.hit.critFormula);
			damageFormulaExpression = itemData.hit.formula;
			missDamageFormulaExpression = itemData.miss.formula;
			critDamageFormulaExpression = itemData.hit.critFormula;

			//Should now be redudent with everything moved into the Helper#CommonReplace function

			//Add seconadary weapons damage into parts
			const secondaryDamageExpressionHelper = (oldParts, expressionParts, newPartsArr) => {
				const newParts = newPartsArr.map(d => {
					options.formulaInnerData = foundry.utils.mergeObject(options.formulaInnerData, utils.getDataObject(d.formula, rollData));
					const formula = Roll.replaceFormulaData(d.formula, rollData);
					if (d.type.size) {
						return returnDamageRollAndOptionalType(formula, [...d.type].join(","));
					}
					else {
						return formula;
					}
				});

				Array.prototype.push.apply(oldParts, newParts);
				Array.prototype.push.apply(expressionParts, newParts.map(part => { return { target: part, value: "@wep2ndryDamage" };}));
			};
			//I really want to factor this, but they are annoyingly different enough to make it too headache inducing
			if (weaponUse) {
				if (itemData.hit.formula.includes("@wepDamage") && weaponUse.system.damage.parts.length) {
					secondaryDamageExpressionHelper(parts, partsExpressionReplacements, weaponUse.system.damage.parts);
				}
				if (itemData.hit.critFormula.includes("@wepCritBonus") && weaponUse.system.damageCrit.parts.length) {
					secondaryDamageExpressionHelper(partsCrit, partsCritExpressionReplacement, weaponUse.system.damageCrit.parts);
				}

				if (itemData.hit.formula.includes("@impDamage") && weaponUse.isActorImplementProficient && weaponUse.system.damageImp.parts.length) {
					secondaryDamageExpressionHelper(parts, partsExpressionReplacements, weaponUse.system.damageImp.parts);
				}
				if (itemData.hit.critFormula.includes("@impCritBonus") && weaponUse.isActorImplementProficient && weaponUse.system.damageCritImp.parts.length) {
					secondaryDamageExpressionHelper(partsCrit, partsCritExpressionReplacement, weaponUse.system.damageCritImp.parts);
				}

				if (itemData.miss.formula.includes("@wepDamage") && weaponUse.system.damage.parts.length) {
					secondaryDamageExpressionHelper(partsMiss, partsMissExpressionReplacement, weaponUse.system.damage.parts);
				}
				if (itemData.miss.formula.includes("@impDamage") && weaponUse.isActorImplementProficient && weaponUse.system.damageImp.parts.length) {
					secondaryDamageExpressionHelper(partsMiss, partsMissExpressionReplacement, weaponUse.system.damageImp.parts);
				}
			}
		}

		// Adjust damage from versatile usage
		if (weaponUse) {
			if (weaponUse.system.properties["ver"] && (weaponUse.system.weaponHand === "hTwo")) {
				damageFormula += " + 1";
				critDamageFormula += " + 1";
				damageFormulaExpression += " + @versatile";
				critDamageFormulaExpression += " + @versatile";
				options.formulaInnerData.versatile = 1;
			}
			if (weaponUse.system.properties["hic"]) {
				let weaponDice = weaponUse.getWepDice(this.actor?.system.tier);

				critDamageFormula += ` + ${weaponDice}`;
				critDamageFormulaExpression += " + @highCrit";
			}
		}

		if (this.system?.hit?.damageBonusNull) utils.debugLog("Ignoring damage bonuses due to power config.");

		// Define Roll Data
		if (!this.system?.hit?.damageBonusNull) {
			const actorBonus = foundry.utils.getProperty(actorInnerData, `bonuses.${itemData.actionType}`) || {};
			if (actorBonus.damage && parseInt(actorBonus.damage)) {
				// parts.push("@dmg");
				// partsCrit.push("@dmg");
				// rollData["dmg"] = actorBonus.damage;
				if (damageFormula) damageFormula += `+ ${actorBonus.damage}`;
				if (missDamageFormula) missDamageFormula += `+ ${actorBonus.damage}`;
				if (critDamageFormula) critDamageFormula += `+ ${actorBonus.damage}`;
				if (damageFormulaExpression) damageFormulaExpression += "+ @actorBonusDamage";
				if (missDamageFormulaExpression) missDamageFormulaExpression += "+ @actorBonusDamage";
				if (critDamageFormulaExpression) critDamageFormulaExpression += "+ @actorBonusDamage";
				options.formulaInnerData.actorBonusDamage = actorBonus.damage;
			}
		}

		const extraDamageParts = [];
		if (!this.system?.hit?.damageBonusNull) {
			await utils.applyEffects(rollData, actorData, itemData, weaponData, "damage", extraDamageParts, null, options);
		}

		// Ammunition Damage from power
		if (powerAmmo) {
			if (powerAmmo.system?.damage.parts.length > 0) {
				parts.push("@powAmmo");
				rollData["powAmmo"] = powerAmmo.system.damage.parts.map(p => p.formula).join("+");
			}
			if (powerAmmo.system?.damageCrit.parts.length > 0) {
				partsCrit.push("@powAmmoC");
				rollData["powAmmoC"] = powerAmmo.system.damageCrit.parts.map(p => p.formula).join("+");
			}
			if (powerAmmo.system?.damageMiss.parts.length > 0) {
				partsMiss.push("@powAmmoM");
				rollData["powAmmoM"] = powerAmmo.system.damageMiss.parts.map(p => p.formula).join("+");
			}
			flavor += ` [${powerAmmo.name}]`;
			delete this._ammo;
		}

		// Ammunition Damage from weapon
		if (weaponUse) {
			//console.debug(weaponUse?._ammo);
			if (weaponAmmo) {
				//console.debug(weaponAmmo);
				if (weaponAmmo.system?.damage.parts.length > 0) {
					parts.push("@ammo");
					rollData["ammo"] = weaponAmmo.system.damage.parts.map(p => p.formula).join("+");
				}
				if (weaponAmmo.system?.damageCrit.parts.length > 0) {
					partsCrit.push("@ammoC");
					rollData["ammoC"] = weaponAmmo.system.damageCrit.parts.map(p => p.formula).join("+");
				}
				if (weaponAmmo.system?.damageMiss.parts.length > 0) {
					partsMiss.push("@ammoM");
					rollData["ammoM"] = weaponAmmo.system.damageMiss.parts.map(p => p.formula).join("+");
				}

				flavor += ` [${weaponAmmo.name}]`;
				delete weaponUse._ammo;
			}
			title += ` with ${weaponUse.name}`;
			flavor += ` with ${weaponUse.name}`;
		}

		// Extra damage
		if (extraDamageParts.length) {
			for (const part of extraDamageParts) {
				parts.push(part);
				partsExpressionReplacements.unshift({ target: part, value: "@extraDamage" });

				if (critDamageFormula) {
					const maxRoll = await new Roll(part).evaluate({ maximize: true });
					let critPart = `(${maxRoll.total})`;
					if (maxRoll.terms[0].flavor) critPart += `[${maxRoll.terms[0].flavor}]`;
					partsCrit.push(critPart);
					partsCritExpressionReplacement.unshift({ target: critPart, value: "@extraDamage" });
				}
				if (missDamageFormula) {
					partsMiss.push(part);
					partsMissExpressionReplacement.unshift({ target: part, value: "@extraDamage" });
				}
			}
		}

		//Add powers text to message.
		// if(itemData.hit?.detail) flavor += '<br>Hit: ' + itemData.hit.detail
		// if(itemData.miss?.detail) flavor += '<br>Miss: ' + itemData.miss.detail
		// if(itemData.effect?.detail) flavor += '<br>Effect: ' + itemData.effect.detail;
		// Call the roll helper utility

		if (itemData.miss.halfDamage) {
			options.divisors.miss.value *= 2;
			options.divisors.miss.reason.push(_loc("DND4E.Miss"));
			missDamageFormula = damageFormula;
		}

		if (game.settings.get("dnd4e", "dynamicAutomation") && itemData.attack.isAttack && actorData.statuses.has("weakened")) {
			options.divisors.normal.value *= 2;
			options.divisors.normal.reason.push(_loc("EFFECT.statusWeakened"));
			options.divisors.crit.value *= 2;
			options.divisors.crit.reason.push(_loc("EFFECT.statusWeakened"));
			options.divisors.miss.value *= 2;
			options.divisors.miss.reason.push(_loc("EFFECT.statusWeakened"));
		}

		if (missDamageFormula.includes("@damageFormula")) {
			missDamageFormula = missDamageFormula.replace("@damageFormula", utils.bracketed(damageFormula));
		}

		if (missDamageFormula.includes("@halfDamageFormula")) {
			missDamageFormula = missDamageFormula.replace("@halfDamageFormula", utils.bracketed(`${damageFormula}/2`));
		}

		const primaryDamageStr = primaryDamage ? `[${primaryDamage}]` : "";
		if (primaryDamage) options.flavor = primaryDamage;
		if (damageFormula) parts.unshift(`(${damageFormula})${primaryDamageStr}`);
		if (critDamageFormula) partsCrit.unshift(`(${critDamageFormula})${primaryDamageStr}`);
		if (missDamageFormula) partsMiss.unshift(`(${missDamageFormula})${primaryDamageStr}`);
		if (damageFormulaExpression) partsExpressionReplacements.unshift({ target: parts[0], value: damageFormulaExpression });
		if (critDamageFormulaExpression) partsCritExpressionReplacement.unshift({ target: partsCrit[0], value: critDamageFormulaExpression });
		if (missDamageFormulaExpression) partsMissExpressionReplacement.unshift({ target: partsMiss[0], value: missDamageFormulaExpression });

		const speaker = ChatMessage.getSpeaker({ actor: this.actor });

		Hooks.callAll("dnd4e.rollDamage", this, speaker);

		const check = await damageRoll({
			event,
			parts,
			partsCrit,
			partsMiss,
			partsExpressionReplacements,
			partsCritExpressionReplacement,
			partsMissExpressionReplacement,
			actor: this.actor,
			data: rollData,
			title,
			flavor,
			speaker,
			dialogOptions: {
				width: 400,
				top: event ? event.clientY - 80 : null,
				left: window.innerWidth - 710,
			},
			messageData: { flags: { dnd4e: { roll: { type: "damage", itemId: this.id } } } },
			options,
			fastForward,
			isCharge: variance?.isCharge || false,
			isOpp: variance?.isOpp || false,
			allowCritical: !!partsCrit?.length,
		});
		utils.endEffects(this.actor, ["damage"]);
		return check;
	}

	/* -------------------------------------------- */
	/**
	 *
	 * @returns {Promise<Roll>}   A Promise which resolves to the created Roll instance
	 */
	rollHealing({ event, spellLevel = null, fastForward = undefined } = {}) {
		const itemData = this.system;
		const actorData = this.actor;
		const actorInnerData = this.actor?.system;
		const weaponUse = utils.getWeaponUse(itemData, this.actor);

		if (utils.lacksRequiredWeaponEquipped(itemData, weaponUse)) {
			ui.notifications.error(_loc("DND4E.LackRequiredWeapon"));
			return null;
		}

		if (!this.hasHealing) {
			ui.notifications.error("You may not make a Healing Roll with this Item.");
			return null;
		}

		// Get roll data
		const rollData = this.getRollData();
		if (spellLevel) rollData.item.level = spellLevel;

		// Get message labels
		const title = `${this.name} - ${_loc("DND4E.HealingRoll")}`;
		let flavor = this.labels.damageTypes?.length ? `${title} (${this.labels.damageTypes})` : title;

		// Define Roll parts
		const parts = itemData.damage.parts.map(d => d[0]);
		const partsExpressionReplacements = itemData.damage.parts.map(part => { return { target: part[0], value: "@wep2ndryDamage" };});

		const options = { formulaInnerData: {}, bonuses: foundry.utils.deepClone(Roll4e.DEFAULT_OPTIONS.bonuses) };
		const formulaHelper = (formula) => {
			// store the values that were used to sub in any formulas
			options.formulaInnerData = foundry.utils.mergeObject(options.formulaInnerData, utils.getDataObject(formula, actorData.getRollData(), rollData));
			// convert formula and type into a single string of "substituted formula [type]"
			return Roll.replaceFormulaData(formula, rollData);
		};

		//Add power healing into parts
		if (!itemData.hit?.healFormula) {
			itemData.hit.healFormula = "0";
		}
		let surge = itemData.hit.healSurge ? `, ${itemData.hit.healSurge}` : "";
		parts.unshift(`(${formulaHelper(itemData.hit.healFormula)})[heal${surge}]`); //add healFormula here
		//Add seconadary weapons damage into parts
		if (weaponUse) {
			if (itemData.hit.healFormula.includes("@wepDamage") && weaponUse.system.damage.parts.length) {
				Array.prototype.push.apply(parts, weaponUse.system.damage.parts.map(d => formulaHelper(d[0])));
				Array.prototype.push.apply(partsExpressionReplacements, weaponUse.system.damage.parts.map(part => { return { target: part[0], value: "@wep2ndryDamage" };}));
			}

			if (itemData.hit.healFormula.includes("@impDamage") && weaponUse.isActorImplementProficient && weaponUse.system.damageImp.parts.length) {
				Array.prototype.push.apply(parts, weaponUse.system.damageImp.parts.map(d => formulaHelper(d[0])));
				Array.prototype.push.apply(partsExpressionReplacements, weaponUse.system.damageImp.parts.map(part => { return { target: part[0], value: "@wep2ndryDamage" };}));
			}
		}

		// Adjust damage from versatile usage
    let versatile = false;
		if (weaponUse) {
			if (weaponUse.system.properties["ver"] && (weaponUse.system.weaponHand === "hTwo")) {
				parts.push("1");
        versatile = true;
				partsExpressionReplacements.push({ target: "1", value: "@versatile" });
			}
		}

		// Define Roll Data
		const actorBonus = foundry.utils.getProperty(actorInnerData, `bonuses.${itemData.actionType}`) || {};
		if (actorBonus.damage && (parseInt(actorBonus.damage) !== 0)) {
			parts.push("@dmg");
			rollData["dmg"] = actorBonus.damage;
		}

		// Ammunition Damage from power
		if (this._ammo) {
			parts.push("@ammo");
			rollData["ammo"] = this._ammo.system.damage.parts.map(p => p.formula).join(" + ");
			flavor += ` [${this._ammo.name}]`;
			delete this._ammo;
		}

		// Ammunition Damage from weapon
		if (weaponUse) {
			if (weaponUse._ammo) {
				parts.push("@ammoW");
				rollData["ammoW"] = weaponUse._ammo.system.damage.parts.map(p => p.formula).join(" + ");
				flavor += ` [${weaponUse._ammo.name}]`;
				delete weaponUse._ammo;
			}
		}
		//Add powers text to message.
		// if(itemData.hit?.detail) flavor += '<br>Hit: ' + itemData.hit.detail
		// if(itemData.miss?.detail) flavor += '<br>Miss: ' + itemData.miss.detail
		// if(itemData.effect?.detail) flavor += '<br>Effect: ' + itemData.effect.detail;

		const speaker = ChatMessage.getSpeaker({ actor: this.actor });

		Hooks.callAll("dnd4e.rollHealing", this, speaker);

		utils.endEffects(this.actor, ["heal"]);

		// Call the roll helper utility
		return damageRoll({
			event,
			parts,
			partsExpressionReplacements,
			actor: this.actor,
			data: rollData,
			title,
			healingRoll: true,
			flavor,
			speaker,
			dialogOptions: {
				width: 400,
				top: event ? event.clientY - 80 : null,
				left: window.innerWidth - 710,
			},
			messageData: { flags: { dnd4e: { roll: { type: "healing", itemId: this.id, "versatile": versatile} } } },
			options,
			fastForward,
		});
	}

	/* -------------------------------------------- */

	/**
	 * Place an attack roll using an item (weapon, feat, spell, or equipment)
	 * Rely upon the d20Roll logic for the core implementation
	 *
	 * @returns {Promise.<Roll>}   A Promise which resolves to the created Roll instance
	 */
	async rollFormula(options = {}) {
		if (!this.system.formula) {
			throw new Error("This Item does not have a formula to roll!");
		}

		// Define Roll Data
		const rollData = this.getRollData();
		if (options.spellLevel) rollData.item.level = options.spellLevel;
		const title = `${this.name} - ${_loc("DND4E.OtherFormula")}`;

		// Invoke the roll and submit it to chat
		// const roll = await new Roll(rollData.item.formula, rollData).roll({async : true});
		const roll = await new Roll(rollData.item.formula, rollData).roll();
		roll.toMessage({
			speaker: ChatMessage.getSpeaker({ actor: this.actor }),
			flavor: this.system.description.chat || title,
			messageMode: game.settings.get("core", "messageMode"),
			flags: { dnd4e: { roll: { type: "other", itemId: this.id } } },
		});
		return roll;
	}

	/* -------------------------------------------- */

	/**
	 * Use a consumable item, deducting from the quantity or charges of the item.
	 * @param {boolean} configureDialog   Whether to show a configuration dialog
	 * @returns {boolean}                  Whether further execution should be prevented
	 * @private
	 */
	async _rollConsumable(configureDialog) {
		if (this.type !== "consumable") throw new Error("Wrong Item type");
		const itemData = this.system;

		// Determine whether to deduct uses of the item
		const uses = itemData.uses || {};
		const autoDestroy = uses.autoDestroy;
		let usesCharges = !!uses.per && (this.preparedMaxUses > 0);
		const recharge = itemData.recharge || {};
		const usesRecharge = !!recharge.value;
		const replenishes = uses.max && ["day", "enc", "round"].includes(uses.per) && !autoDestroy;

		// Display a configuration dialog to confirm the usage
		let placeTemplate = false;
		let consume = uses.autoUse || true;
		if (configureDialog) {
			const usage = await AbilityUseDialog.create(this);
			if (usage === null) return false;
			consume = Boolean(usage.get("consumeUse"));
			placeTemplate = Boolean(usage.get("placeTemplate"));
		}

		// Update Item data
		if (consume) {
			const current = uses.value || 0;
			const remaining = usesCharges ? Math.max(current - 1, 0) : current;
			if (usesRecharge) await this.update({ "system.recharge.charged": false });
			else {
				const q = itemData.quantity;
				// Case 1, reduce charges
				if (remaining || ((q === 1) && replenishes && (current > 0))) {
					await this.update({ "system.uses.value": remaining });
				}
				// Case 2, reduce quantity
				else if ((q > 1) && !replenishes) {
					await this.update({ "system.quantity": q - 1, "system.uses.value": this.preparedMaxUses || 0 });
				}
				// Case 3, destroy the item
				else if ((q <= 1) && autoDestroy) {
					await this.actor?.deleteEmbeddedDocuments("Item", [this.id]);
				}
				// Case 4, reduce item to 0 quantity and 0 charges
				else if ((q === 1) && !replenishes) {
					await this.update({ "system.quantity": q - 1, "system.uses.value": 0 });
				}
				// Failsafe, item unusable, display warning and do nothing
				else {
					ui.notifications.warn(_loc("DND4E.ItemNoUses", { name: this.name }));
				}
			}
		}

		// Maybe initiate template placement workflow
		if (this.hasAreaTarget && placeTemplate) {
			if (this.isEmbedded && this.parent.sheet) this.parent.sheet.minimize();
			await this.placeTemplate();
		}
		return true;
	}

	/* -------------------------------------------- */

	/**
	 * Perform an ability recharge test for an item which uses the d6 recharge mechanic
	 * @returns {Promise<Roll>}   A Promise which resolves to the created Roll instance
	 */
	async rollRecharge() {
		const data = this.system;
		if (!data.recharge.value) return;

		// Roll the check
		// const roll = await new Roll("1d6").roll({async: true});
		const roll = await new Roll("1d6").roll();
		const success = roll.total >= parseInt(data.recharge.value);

		// Display a Chat Message
		const promises = [roll.toMessage({
			flavor: `${_loc("DND4E.ItemRechargeCheck", { name: this.name })} - ${_loc(success ? "DND4E.ItemRechargeSuccess" : "DND4E.ItemRechargeFailure")}`,
			speaker: ChatMessage.getSpeaker({ actor: this.actor, token: this.actor?.token }),
		})];

		// Update the Item data
		if (success) promises.push(this.update({ "system.recharge.charged": true }));
		return Promise.all(promises).then(() => roll);
	}

	/* -------------------------------------------- */

	/**
	 * Roll a Tool Check. Rely upon the d20Roll logic for the core implementation
	 * @param {Object} options   Roll configuration options provided to the d20Roll function
	 * @returns {Promise<Roll>}   A Promise which resolves to the created Roll instance
	 */
	rollToolCheck(options = {}) {
		return this.rollToolOrRitualCheck("tool", "DND4E.ToolCheck", options);
	}

	/**
	 * Roll a Ritual Check. Rely upon the d20Roll logic for the core implementation
	 * @param {Object} options   Roll configuration options provided to the d20Roll function
	 * @returns {Promise<Roll>}   A Promise which resolves to the created Roll instance
	 */
	rollRitualCheck(options = {}) {
		return this.rollToolOrRitualCheck("ritual", "DND4E.RitualCheck", options);
	}

	rollToolOrRitualCheck(rollType, titleKey, options = {}) {

		//if ( this.type !== "tool" ) throw "Wrong item type!";
		// Prepare roll data
		let rollData = this.getRollData();
		const parts = ["@" + rollType];

		if (this.system.formula) {
			rollData[rollType] = Roll.replaceFormulaData(this.system.formula.replace("@attribute", utils.byString(this.system.attribute, this.actor?.system)), this.getRollData());
		} else {
			rollData[rollType] = `1d20 + ${utils.byString(this.system.attribute, this.actor?.system)}`;
			if (this.system.bonus) {
				//if does not srtart with a number sign add one
				let trimmedbonus = this.system.bonus.toString().trim();
				if (!(trimmedbonus.startsWith("+") || trimmedbonus.startsWith("-"))) {
					trimmedbonus = " + " + trimmedbonus;
				}
				rollData[rollType] += `${trimmedbonus}`;
			}
		}
		utils.debugLog(rollData[rollType]);
		const title = `${this.name} - ${_loc(titleKey)}`;

		const label = utils.byString(this.system.attribute.replace(".mod", ".label").replace(".total", ".label"), this.actor?.system);

		const flavour = this.system.description.chat ? `${this.system.description.chat} (${label} check)` : `${this.name} - ${_loc(titleKey)}  (${label} check)`;
		// Compose the roll data
		const rollConfig = foundry.utils.mergeObject({
			parts: parts,
			data: rollData,
			title: title,
			speaker: ChatMessage.getSpeaker({ actor: this.actor }),
			flavor: flavour,
			dialogOptions: {
				width: 400,
				top: options.event ? options.event.clientY - 80 : null,
				left: window.innerWidth - 710,
			},
			messageData: { flags: { dnd4e: { roll: { type: rollType, itemId: this.id } } } },
		}, options);

		rollConfig.event = options.event;
		// Call the roll helper utility
		return d20Roll(null, rollConfig);
	}

	/* -------------------------------------------- */

	getWepDice(weaponNum) {
		if (!["power", "weapon"].includes(this.type)) return 0;

		const weaponData = this.type === "weapon" ? this.system : (this.type == "power" ? utils.getWeaponUse(this.system, this.actor)?.system : null);
		if (!weaponData) return 0;

		let parts = weaponData.damageDice.parts;
		//let indexStart = newFormula.indexOf("@wepDice")+8;

		weaponNum = weaponNum || 1;//newFormula.substring(indexStart).match(/\(([^)]+)\)/)[1]
		//weaponNum = eval(weaponNum.replaceAll(/[a-z]/gi, ''));

		if (typeof (weaponNum) !== "number") weaponNum = 1;

		let dice = "";
		for (let i = 0; i < parts.length; i++) {
			if (!parts[i].numDice || !parts[i].numFaces) continue;

			let quantity = Roll.replaceFormulaData(parts[i].numDice, this.actor?.getRollData(), { recursive: true });
			let r = new Roll(`${quantity}`);

			if (r.isDeterministic) {
				r.evaluateSync();
				quantity = r.total;
			}

			if (weaponData.properties.bru) {
				dice += `${quantity * weaponNum}d${parts[i].numFaces}rr<=${weaponData.brutalNum || 1}`;
			}
			else {
				dice += `${quantity * weaponNum}d${parts[i].numFaces}`;
			}
			if (i < parts.length - 1) dice += " + ";
		}
		const possibleDice = Roll.replaceFormulaData(dice, this.actor?.getRollData(), { recursive: true });
		dice = possibleDice !== 0 ? possibleDice : dice; //there probably shouldn't be any formula left, because @wepDice is a formula contents under our command.	So if we had hit the bottom of the recursion tree, just try the original
		return dice;
	}

	getWepMax() {
		if (!["power", "weapon"].includes(this.type)) return 0;

		const weaponData = this.type === "weapon" ? this.system : (this.type == "power" ? utils.getWeaponUse(this.system, this.actor)?.system : null);
		if (!weaponData) return 0;

		let parts = weaponData.damageDice.parts;
		let dice = "";
		for (let i = 0; i < parts.length; i++) {
			if (!parts[i].numDice || !parts[i].numFaces) continue;
			dice += `(${parts[i].numDice} * ${parts[i].numFaces})`;
			if (i < parts.length - 1) dice += " + ";
		}
		dice = Roll.replaceFormulaData(dice, this.actor?.getRollData(), { recursive: true });
		let r = new Roll(`${dice}`);
		if (dice) {
			r.evaluateSync({ maximize: true });
			return r.total;
		} else {
			return dice;
		}
	}

	getPowBase() {
		if (this.type !== "power") return 0;
		let powerData = this.system;
		if (!powerData.hit?.baseQuantity) return;
		let quantity = Roll.replaceFormulaData(powerData.hit.baseQuantity, this.actor?.getRollData(), { recursive: true });
		let r = new Roll(`${quantity}`);

		//Just to help keep the rolls cleaner, look for Deterministic elements to remove
		if (r.isDeterministic) {
			r.evaluateSync();
			quantity = r.total;
		}

		let diceType = powerData.hit.baseDiceType.toLowerCase();

		if (quantity === "") quantity = 1;

		let dice = "";

		// Handle Weapon Type Damage
		if (diceType.includes("weapon")) {
			const weaponData = utils.getWeaponUse(this.system, this.actor)?.system;
			if (weaponData) {
				let parts = weaponData.damageDice.parts;
				for (let i = 0; i < parts.length; i++) {

					if (!parts[i].numDice || !parts[i].numFaces) continue;

					let weaponDiceQuantity = Roll.replaceFormulaData(`(${quantity}) * (${parts[i].numDice})`, this.actor?.getRollData(), { recursive: true });
					let r2 = new Roll(`${weaponDiceQuantity}`);

					if (r2.isDeterministic) {
						r2.evaluateSync();
						weaponDiceQuantity = r2.total;
					}
					if (weaponData.properties.bru) {
						dice += `${weaponDiceQuantity}d${parts[i].numFaces}${parts[i].modifier}rr<=${weaponData.brutalNum || 1}`;
					}
					else {
						dice += `${weaponDiceQuantity}d${parts[i].numFaces}${parts[i].modifier || ""}`;// added a null check to i2 hotfix
					}

					if (i < parts.length - 1) dice += " + ";
				}
			} else {
				return "0";
			}
		}
		// Handle Flat Type Damage
		else if (diceType.includes("flat")) {
			dice += `${quantity}`;
		}
		// Handle Dice Type Damage
		else {
			dice += `${quantity}${diceType}`;
		}

		dice = Roll.replaceFormulaData(dice, this.actor?.getRollData(), { recursive: true });
		return dice;
	}

	getPowMax() {
		if (this.type !== "power") return 0;
		let powerData = this.system;
		if (!powerData.hit?.baseQuantity) return;
		let quantity = Roll.replaceFormulaData(powerData.hit.baseQuantity, this.actor?.getRollData(), { recursive: true });
		let diceType = powerData.hit.baseDiceType.toLowerCase();
		let rQuantity = new Roll(`${quantity}`);
		// rQuantity.evaluate({maximize: true, async: false});
		rQuantity.evaluateSync({ maximize: true });

		//check if is valid number
		if (utils.isNumber(rQuantity.total)) {
			quantity = rQuantity.total;
		} else {
			quantity = 1;
		}

		let dice = "";
		// Handle Weapon Type Damage
		if (diceType.includes("weapon")) {
			const weaponData = utils.getWeaponUse(powerData, this.actor)?.system;
			if (weaponData) {
				let parts = weaponData.damageDice.parts;
				for (let i = 0; i < parts.length; i++) {
					if (!parts[i].numDice || !parts[i].numFaces) continue;
					dice += `(${quantity} * ${parts[i].numDice} * ${parts[i].numFaces})`;
					if (i < parts.length - 1) dice += "+";
				}
			} else {
				return 0;
			}
		}
		// Handle Flat Type Damage
		else if (diceType.includes("flat")) {
			dice += `${quantity}`;
		}
		// Handle Dice Type Damage
		else {
			let diceValue = diceType.match(/\d+/g).join("");
			dice += `${quantity} * ${diceValue}`;
		}
		dice = Roll.replaceFormulaData(dice, this.actor?.getRollData(), { recursive: true });
		let r = new Roll(`${dice}`);
		if (dice) {
			r.evaluateSync({ maximize: true });
			return r.total;
		} else {
			return dice;
		}
	}

	/**
	 * Prepare a data object which is passed to any Roll formulas which are created related to this Item
	 * @private
	 */
	getRollData(options = {}) {
		if (!this.actor) return { item: { ...this.system } };
		const data = { ...(this.actor?.getRollData(options) ?? {}), item: { ...this.system } };
		data.item.name = this.name;
		data.item.flags = foundry.utils.duplicate(this.flags);
		data.item.uuid = this.uuid;

		// Include an ability score modifier if one exists
		const abl = this.abilityMod;
		if (abl) {
			const ability = data.abilities[abl];
			data.mod = ability.mod || 0;
		}

		// Power-specific data for use in formulae
		if (this.type === "power") {
			data.powerMod = Object.keys(data.abilities).includes(data.item.attack?.ability) ? data.abilities[data.item.attack.ability].mod : 0;
			data.powerLevel = data.item.level || 0;
			// If this power is being used with a weapon or implement, its level will overwrite this value
			data.itemLevel = data.powerLevel;
		}

		// Weapon/Implement properties:
		const weapon = this.type === "weapon" ? this : (this.type == "power" ? utils.getWeaponUse(this.system, this.actor) : null);
		const weaponData = weapon ? weapon.system : null;
		const ammo = weaponData ? utils.getAmmoUse(weaponData, this.actor) : utils.getAmmoUse(this.system, this.actor);
		const ammoData = ammo ? ammo.system : null;

		if (weaponData) {
			let enhValue = weaponData.enhance || 0;

			//Ammo enhancement should override weapon enhancement, if it has one
			if (ammoData && (ammoData?.enhance > 0)) enhValue = ammoData.enhance;

			//Using inherent enhancements?
			if (game.settings.get("dnd4e", "inhEnh")) {
				//If our enhancement is lower than the inherent level, adjust it upward
				enhValue = Math.max(enhValue, utils.findKeyScale(data.details.level, CONFIG.DND4E.SCALE.basic, 1));
				console.log(`Checked inherent atk/dmg enhancement of +${utils.findKeyScale(data.details.level, CONFIG.DND4E.SCALE.basic, 1)} for this level against weapon value of +${enhValue}`);
			}

			data.enhanceImp = ((weaponData.type === "implement") || weaponData.properties.imp) ? utils.bracketed(Roll.replaceFormulaData(String(enhValue), data, { recursive: true }) || 0) : 0;
			data.enhance = utils.bracketed(Roll.replaceFormulaData(String(enhValue), data, { recursive: true }) || 0);

			data.itemLevel = weaponData.level || 0;

			data.profBonusO = weaponData.profBonus || 0;
			data.profImpBonusO = weaponData.profImpBonus || 0;

			data.profImpBonus = weapon.isActorImplementProficient ? weaponData.profImpBonus || 0 : 0;
			data.profBonus = weapon.isActorProficient ? weaponData.profBonus || 0 : 0;

			if (weaponData.weaponType === "implement") {
				data.wepAttack = utils.bracketed(Roll.replaceFormulaData(weaponData.attackFormImp, data, { recursive: true }) || 0);
				data.wepDamage = utils.bracketed(Roll.replaceFormulaData(weaponData.damageFormImp, data, { recursive: true }) || 0);
				data.wepCritBonus = utils.bracketed(Roll.replaceFormulaData(weaponData.critDamageFormImp, data, { recursive: true }) || 0);
			}
			else {
				data.wepAttack = utils.bracketed(Roll.replaceFormulaData(weaponData.attackForm, data, { recursive: true }) || 0);
				data.wepDamage = utils.bracketed(Roll.replaceFormulaData(weaponData.damageForm, data, { recursive: true }) || 0);
				data.wepCritBonus = utils.bracketed(Roll.replaceFormulaData(weaponData.critDamageForm, data, { recursive: true }) || 0);
			}

			data.impCritBonus = utils.bracketed(Roll.replaceFormulaData(weaponData.critDamageFormImp, data, { recursive: true }) || 0);

			data.impAttackO = utils.bracketed(Roll.replaceFormulaData(weaponData.attackFormImp, data, { recursive: true }) || 0);
			data.impDamageO = utils.bracketed(Roll.replaceFormulaData(weaponData.damageFormImp, data, { recursive: true }) || 0);

			data.impAttack = utils.bracketed(weapon.isActorImplementProficient ? Roll.replaceFormulaData(weaponData.attackFormImp, data, { recursive: true }) || 0 : 0);
			data.impDamage = utils.bracketed(weapon.isActorImplementProficient ? Roll.replaceFormulaData(weaponData.damageFormImp, data, { recursive: true }) || 0 : 0);
		} else {
			data.profBonusO = 0;
			data.profImpBonusO = 0;

			data.profImpBonus = 0;
			data.profBonus = 0;

			data.wepAttack = 0;
			data.wepDamage = 0;
			data.wepCritBonus = 0;
			data.impCritBonus = 0;

			data.impAttackO = 0;
			data.impDamageO = 0;

			data.impAttack = 0;
			data.impDamage = 0;
		}

		if (["power", "weapon"].includes(this.type)) {
			data.wepDice = this.getWepDice();
			data.wepMax = this.getWepMax();
		}
		if (this.type === "power") {
			data.powBase = this.getPowBase();
			data.powMax = this.getPowMax();
		}

		// Include a proficiency score
		// const prof = "proficient" in rollData.item ? (rollData.item.proficient || 0) : 1;
		// rollData["prof"] = Math.floor(prof * rollData.attributes.prof);

		// Temporary properties from special modes
		data.isCharge = options?.variance?.isCharge || false;
		data.isOpp = options?.variance?.isOpp || false;

		//console.debug(data);

		return data;
	}

	/* -------------------------------------------- */
	/*  Chat Message Helpers                        */
	/* -------------------------------------------- */

	static chatListeners(html) {
		html.addEventListener("click", (event) => {
			if (!event.target) return;
			const el = event.target.closest(".card-buttons button, .effects-tray button");
			if (el) this._onChatCardAction.call(this, event);
		});
		html.addEventListener("click", (event) => {
			if (!event.target) return;
			const el = event.target.closest(".item-name");
			if (el) this._onChatCardToggleContent.call(this, event);
		});

		html.addEventListener("click", (event) => {
			if (!event.target) return;
			const el = event.target.closest(".item-name, .collapsible");
			if (el) this._onChatCardEffectCollapsibleToggleContent.call(this, event);
		});
	}

	static _onChatCardEffectCollapsibleToggleContent(event) {
		// If the user is clicking on a link in the collapsible region, don't collapse
		if (event.target.closest(":is(.item-name, .collapsible) :is(a, button)")) return;

		event.preventDefault();
		const header = event.target.closest("div");
		const card = header.closest(".chat-card");
		const content = card.querySelector(".card-content:not(.details)");

		// if ( content ) content.style.display = content.style.display === "none" ? "block" : "none";
		if (header.classList.contains("collapsible")) {
			header.classList.toggle("collapsed");
			const collapsed = header.classList.contains("collapsed");
			const details = header.querySelector(".collapsible-content");
			details.style.height = collapsed ? "0" : `${details.scrollHeight}px`;

			// Clear the height from the chat popout container so that it appropriately resizes.
			const popout = header.closest(".chat-popout");
			if (popout) popout.style.height = "";
		}
	}
	/* -------------------------------------------- */

	/**
	 * Handle execution of a chat card action via a click event on one of the card buttons
	 * @param {Event} event       The originating click event
	 * @returns {Promise}         A promise which resolves once the handler workflow is complete
	 * @private
	 */
	static async _onChatCardAction(event) {
		event.preventDefault();

		// Extract card data
		const button = event.target;
		button.disabled = true;
		const card = button.closest(".chat-card");
		const messageId = card.closest(".message").dataset.messageId;
		const message = game.messages.get(messageId);
		const action = button.dataset.action;

		//console.debug(message);

		// Validate permission to proceed with the roll
		const isTargetted = (action === "save") || (action === "applyEffect");
		if (!(isTargetted || game.user.isGM || message.isAuthor)) return;

		// Get the Actor from a synthetic Token
		const actor = this._getChatCardActor(card);
		if (!actor) return;

		// Get the Item
		const storedData = message.getFlag("dnd4e", "itemData");
		/** @type {Item4e} */
		const item = storedData ? new this(storedData, { parent: actor }) : actor.items.get(card.dataset.itemId) || storedData;

		if (!item) {
			return ui.notifications.error(_loc("DND4E.ActionWarningNoItem", { item: card.dataset.itemId, name: actor.name }));
		}
		const spellLevel = parseInt(card.dataset.spellLevel) || null;
		const variance = message.flags?.dnd4e?.variance || {};

		//console.debug(variance);

		// Get card targets
		let targets = [];
		if (isTargetted) {
			targets = this._getChatCardTargets(card);
			if (!targets.length) {
				ui.notifications.warn(_loc("DND4E.ActionWarningNoToken"));
				return button.disabled = false;
			}
		}

		// Attack and Damage Rolls
		utils.debugLog(action);
		let effectTargets = game.user.targets; // Set
		if (game.settings.get("dnd4e", "applyEffectsToSelection")) {
			effectTargets = new Set(canvas.tokens.controlled); // Array, convert to set
		}

		if (action === "attack") await item.rollAttack({ event, variance: variance });
		else if (action === "damage") await item.rollDamage({ event, spellLevel, variance: variance });
		else if (action === "healing") await item.rollHealing({ event, spellLevel });
		else if (action === "formula") await item.rollFormula({ event, spellLevel, variance: variance });

		// Effects
		else if (action === "applyEffect") {
			//apply the single effect from button
			// Guard: chat cards can become stale or malformed; ensure uuid exists before parsing.
			const uuid = button.closest("[data-uuid]")?.dataset?.uuid;
			if (!uuid) {
				ui.notifications.warn(_loc("DND4E.ActionWarningNoItem"));
				button.disabled = false;
				return;
			}
			const effectId = uuid.split(".").pop();
			//const effect = effects.await fromUuid(button.closest("[data-uuid]")?.dataset.uuid);
			//Get effect from embedded data, in case the source has been expended/deleted
			const effect = item.effects.get(effectId);
			// Guard: effect might no longer exist on the item (deleted/changed since the message was created).
			if (!effect) {
				ui.notifications.warn(_loc("DND4E.ActionWarningNoItem"));
				button.disabled = false;
				return;
			}
			const targets = game.settings.get("dnd4e", "applyEffectsToSelection") ? canvas.tokens.controlled : game.user.targets;
			// Use optional chaining to avoid hard-crashing if flags are missing.
			utils.applyEffectsToTokens([effect], targets, effect.system.powerEffectType, actor);
		}
		else if (action === "effect") utils.applyAllXEffectsToTokens(item.effects, actor, effectTargets);
		else if (action === "hitEffect") utils.applyEffectsToTokens(item.effects, effectTargets, "hit", actor);
		else if (action === "missEffect") utils.applyEffectsToTokens(item.effects, effectTargets, "miss", actor);
		else if (action === "hitOrMissEffect") utils.applyEffectsToTokens(item.effects, effectTargets, "hitOrMiss", actor);

		// Saving Throws for card targets
		else if (action === "save") {
			for (let a of targets) {
				const speaker = ChatMessage.getSpeaker({ scene: canvas.scene, token: a.token });
				await a.rollAbilitySave(button.dataset.ability, { event, speaker });
			}
		}

		// Tool usage
		else if (action === "toolCheck") await item.rollToolCheck({ event });
		else if (action === "ritualCheck") await item.rollRitualCheck({ event });

		// Spell Template Creation
		else if (action === "placeTemplate") {
			if (item.hasAreaTarget) await item.placeTemplate();
		}

		// Re-enable the button
		button.disabled = false;
	}

	/* -------------------------------------------- */

	/**
	 * Handle toggling the visibility of chat card content when the name is clicked
	 * @param {Event} event   The originating click event
	 * @private
	 */
	static _onChatCardToggleContent(event) {
		event.preventDefault();
		const card = event.target.closest(".item-card");

		/*const header = event.target;
		const card = header.closest(".chat-card");
		const content = card.querySelector(".card-content");
		content.style.display = content.style.display === "none" ? "block" : "none";*/
		card.classList.toggle("collapsed");
	}

	/* -------------------------------------------- */

	/**
	 * Get the Actor which is the author of a chat card
	 * @param {HTMLElement} card    The chat card being used
	 * @returns {Actor4e|null}         The Actor entity or null
	 * @private
	 */
	static _getChatCardActor(card) {
		// Case 1 - a synthetic actor from a Token
		const tokenKey = card.dataset.tokenId;
		if (tokenKey) {
			const [,sceneId,,tokenId] = tokenKey.split(".");
			const scene = game.scenes.get(sceneId);
			if (!scene) return null;
			const tokenData = scene.getEmbeddedDocument("Token", tokenId);
			if (!tokenData) return null;
			const token = new foundry.canvas.placeables.Token(tokenData);
			return token.actor;
		}

		// Case 2 - use Actor ID directory
		const actorId = card.dataset.actorId;
		return game.actors.get(actorId) || null;
	}

	/* -------------------------------------------- */

	/**
	 * Get the Actor which is the author of a chat card
	 * @param {HTMLElement} card    The chat card being used
	 * @returns {Array<Actor4e>}      An Array of Actor entities, if any
	 * @private
	 */
	static _getChatCardTargets(card) {
		const character = game.user.character;
		const controlled = canvas.tokens.controlled;
		const targets = controlled.reduce((arr, t) => t.actor ? arr.concat([t.actor]) : arr, []);
		if (character && (controlled.length === 0)) targets.push(character);
		return targets;
	}

	//SPECIFICALLY for detecting if a power needs a recharge roll
	isOnCooldown() {
		if (this.type !== "power") return false;
		if (this.system.uses.value || (!this.system.uses.value && !this.system.uses.max)) return false;
		if (this.system.type !== "recharge") return false;

		return true;
	}

	/* -------------------------------------------- */
	/*	Getters										*/
	/* -------------------------------------------- */

	/**
	 * Get the weight of all of the currency. Always returns 0 if currency weight is disabled in settings.
	 * @returns {number}
	 */
	get currencyWeight() {
		if (!game.settings.get("dnd4e", "currencyWeight")) return 0;

		let weight = 0;
		for (let [e, v] of Object.entries(this.system.currency)) {
			weight += (e == "ad" ? v / 500 : v / 50);
		}

		return weight;
	}

	/**
	 * Get the weight of all of the Ritual Componets. Always returns 0 if currency weight is disabled in settings.
	 * @returns {number}
	 */
	get ritualCompWeight() {
		if (!game.settings.get("dnd4e", "currencyWeight")) return 0;

		let weight = 0;
		//4e 1gp of residuum weights 0.000002
		for (let [e, v] of Object.entries(this.actor?.system.currency)) {
			weight += v * 0.000002;
		}

		return weight;
	}

	/* -------------------------------------------- */
	/*				Container Functions				*/
	/* -------------------------------------------- */

	/**
	 * The item that contains this item, if it is in a container. Returns a promise if the item is located
	 * in a compendium pack.
	 * @type {Item4e|Promise<Item4e>|null}
	 */
	get container() {
		if (!this.system.container) return null;
		if (this.isEmbedded) return this.actor?.items.get(this.system.container);
		if (this.pack) return game.packs.get(this.pack).getDocument(this.system.container);
		return game.items.get(this.system.container);
	}

	/* -------------------------------------------- */

	/**
	 * Get all of the items contained in this container. A promise if item is within a compendium.
	 * @type {Collection<Item4e>|Promise<Collection<Item4e>>}
	 */
	get contents() {
		const parent = this;

		if (!parent) return new foundry.utils.Collection();

		// If in a compendium, fetch using getDocuments and return a promise
		if (parent.pack && !parent.isEmbedded) {
			const pack = game.packs.get(parent.pack);
			return pack.getDocuments({ system: { container: parent.id } }).then(d =>
				new foundry.utils.Collection(d.map(d => [d.id, d])),
			);
		}

		// Otherwise use local document collection
		return (parent.isEmbedded ? parent.actor.items : game.items).reduce((collection, item) => {
			if (item.system.container === parent.id) collection.set(item.id, item);
			return collection;
		}, new foundry.utils.Collection());
	}

	/* --------------------------------------------- */

	/**
	 * Get all of the items in this container and any sub-containers. A promise if item is within a compendium.
	 * @type {Collection<Item4e>|Promise<Collection<Item4e>>}
	 */
	get allContainedItems() {
		if (this.parent?.pack) return this.#allContainedItems();

		return this.contents.reduce((collection, item) => {
			collection.set(item.id, item);
			if (item.type === "container") item.system.allContainedItems.forEach(i => collection.set(i.id, i));
			return collection;
		}, new foundry.utils.Collection());
	}

	/* -------------------------------------------- */

	/**
	 * Fetch a specific contained item.
	 * @param {string} id                 ID of the item to fetch.
	 * @returns {Item4e|Promise<Item4e>}  Item if found.
	 */
	getContainedItem(id) {
		if (this.isEmbedded) return this.actor?.items.get(id);
		if (this.parent?.pack) return game.packs.get(this.parent.pack)?.getDocument(id);
		return game.items.get(id);
	}

	/** @inheritdoc */
	async _handleDroppedEntry(target, data) {

		// Obtain the dropped Document

		let item = await Item.fromDropData(data); //this._getDroppedEntryFromData(data);
		if (!item) return;

		const oldContainer = item.container;

		// Create item and its contents if it doesn't already exist here
		if (!this._entryAlreadyExists(item)) {
			const toCreate = await Item4e.createWithContents([item]);
			const folder = target?.closest("[data-folder-id]")?.dataset.folderId;
			if (folder) toCreate.map(d => d.folder = folder);
			[item] = await Item4e.createDocuments(toCreate, { keepId: true });
		}
		// Otherwise, if it is within a container, take it out
		else if (oldContainer) {
			await item.update({ "system.container": null });
		}

		// refresh any container sheets if open... TODO, this doesn't refresh the sheet for others veiwing it.
		// if(oldContainer) oldContainer.sheet.render(oldContainer.sheet.rendered);

		// Let parent method perform sorting
		super._handleDroppedEntry(target, item.toDragData());
	}

	/* -------------------------------------------- */

	/**
	 * Asynchronous helper method for fetching all contained items from a compendium.
	 * @returns {Promise<Collection<Item4e>>}
	 * @private
	 */
	async #allContainedItems() {
		return (await this.contents).reduce(async (promise, item) => {
			const collection = await promise;
			collection.set(item.id, item);
			if (item.type === "container") (await item.system.allContainedItems).forEach(i => collection.set(i.id, i));
			return collection;
		}, new foundry.utils.Collection());
	}

	/* -------------------------------------------- */

	/**
	 * Number of items contained in this container including items in sub-containers. Result is a promise if item
	 * is within a compendium.
	 * @type {number|Promise<number>}
	 */
	get contentsCount() {
		const reducer = (count, item) => count + item.system.quantity;
		const items = this.allContainedItems;
		if (items instanceof Promise) return items.then(items => items.reduce(reducer, 0));
		return items.reduce(reducer, 0);
	}

	/* -------------------------------------------- */

	/**
	 * Weight of the items in this container. Result is a promise if item is within a compendium.
	 * @type {number|Promise<number>}
	 */
	get contentsWeight() {
		if (this.pack && !this.isEmbedded) return this.#contentsWeight();
		return this.contents.reduce((weight, item) => weight + item.totalWeight, this.currencyWeight);
	}

	/**
	 * Asynchronous helper method for calculating the weight of items in a compendium.
	 * @returns {Promise<number>}
	 */
	async #contentsWeight() {
		const contents = await this.contents;
		return contents.reduce(async (weight, item) => await weight + await item.system.totalWeight, this.currencyWeight);
	}

	/* -------------------------------------------- */

	/**
	 * The weight of this container with all of its contents. Result is a promise if item is within a compendium.
	 * @type {number|Promise<number>}
	 */
	get totalWeight() {

		if (this.type !== "backpack") {
			return (this.system.quantity * this.system.weight).toNearest(0.01);
		}

		if (this.system.capacity.weightless) return this.system.weight;
		const containedWeight = this.contentsWeight;
		if (containedWeight instanceof Promise) return containedWeight.then(c => this.system.weight + c);
		return this.system.weight + containedWeight;
	}

	/* -------------------------------------------- */
	/*  Socket Event Handlers                       */
	/* -------------------------------------------- */

	/**
	 * Trigger a render on all sheets for items within which this item is contained.
	 * @param {Object} [options={}]
	 * @param {Object} [options.rendering]        Additional rendering options.
	 * @param {string} [options.formerContainer]  UUID of the former container if this item was moved.
	 * @protected
	 */
	async _renderContainers({ formerContainer, ...rendering } = {}) {
		if (!this.container && !formerContainer) return;

		// Render this item's container & any containers it is within
		const parentContainers = await this.allContainers();
		parentContainers.forEach(c => c.sheet?.render(false, rendering));

		// Render the actor sheet, compendium, or sidebar
		if (this.parent?.isEmbedded) this.parent.actor.sheet?.render(false, rendering);
		else if (this.parent?.pack) game.packs.get(this.parent.pack).apps.forEach(a => a.render(false, rendering));
		else ui.items.render(false);

		// Render former container if it was moved between containers
		if (formerContainer) {
			const former = await fromUuid(formerContainer);
			former.render(false, rendering);
			former._renderContainers(rendering);
		}
	}

	/* -------------------------------------------- */

	/**
	 * All of the containers this item is within up to the parent actor or collection.
	 * @returns {Promise<Item4e[]>}
	 */
	async allContainers() {
		let item = this;
		let container;
		let depth = 0;
		const containers = [];

		while ((container = await item.container) && (depth < CONFIG.DND4E.PhysicalItemTemplate.MAX_DEPTH)) {
			containers.push(container);
			item = container;
			depth++;
		}
		return containers;
	}

	/* -------------------------------------------- */

	/** @inheritdoc */
	_onCreate(data, options, userId) {
		super._onCreate(data, options, userId);
		this._renderContainers();
	}

	/* -------------------------------------------- */

	/** @inheritdoc */
	_onUpdate(changed, options, userId) {
		super._onUpdate(changed, options, userId);
		this._renderContainers({ formerContainer: options.formerContainer });
	}

	/* -------------------------------------------- */

	/** @inheritdoc */
	_onDelete(options, userId) {
		super._onDelete(options, userId);
		this._renderContainers();
	}

	/* -------------------------------------------- */
	/*	Factory Methods								*/
	/* -------------------------------------------- */

	/**
	 * Prepare creation data for the provided items and any items contained within them. The data created by this method
	 * can be passed to `createDocuments` with `keepId` always set to true to maintain links to container contents.
	 * @param {Item4e[]} items								Items to create.
	 * @param {Object} [context={}]							Context for the item's creation.
	 * @param {Item4e} [context.container]					Container in which to create the item.
	 * @param {boolean} [context.keepId=false]				Should IDs be maintained?
	 * @param {Function} [context.transformAll]				Method called on provided items and their contents.
	 * @param {Function} [context.transformFirst]			Method called only on provided items.
	 * @returns {Promise<Object[]>}							Data for items to be created.
	 */
	static async createWithContents(items, { container, keepId = false, transformAll, transformFirst } = {}) {
		let depth = 0;
		if (container) {
			depth = 1 + (await container.allContainers()).length;
			if (depth > CONFIG.DND4E.PhysicalItemTemplate.MAX_DEPTH) {
				ui.notifications.warn(_loc("DND4E.ContainerMaxDepth", { depth: CONFIG.DND4E.PhysicalItemTemplate.MAX_DEPTH }));
				return;
			}
		}

		const createItemData = async (item, containerId, depth) => {
			let newItemData = transformAll ? await transformAll(item) : item;

			if (transformFirst && (depth === 0)) newItemData = await transformFirst(newItemData);
			if (!newItemData) return;
			if (newItemData instanceof Item) newItemData = newItemData.toObject();
			foundry.utils.mergeObject(newItemData, { "system.container": containerId });
			if (!keepId) newItemData._id = foundry.utils.randomID();

			created.push(newItemData);

			const contents = await item.contents;
			if (contents && (depth < CONFIG.DND4E.PhysicalItemTemplate.MAX_DEPTH)) {
				for (const doc of contents) await createItemData(doc, newItemData._id, depth + 1);
			}
		};

		const created = [];
		for (const item of items) await createItemData(item, container?.id, depth);
		return created;
	}

	/* --------------------------------------------
	/*	HIDE OBSOLETE ITEMS
	/*  Transitional tool that removes obsolete item types
	/*  from the "create item" dialogue, with the goal of
	/*  preventing their creation from now on.
	/*  When the obsolete item types are removed from the
	/*	system template, this override should be removed too.
	/* -------------------------------------------- */
	static createDialog(data = {}, { parent = null, pack = null, types, ...options } = {}) {
		try {
			types ??= Item.TYPES.filter(name => !["classFeats", "raceFeats", "feat", "pathFeats", "destinyFeats"].includes(name));
		} catch(e) {
			console.error(`Failed to hide obsolete item types: ${e}`);
		}
		return super.createDialog(data, { parent, pack, types, ...options });
	}

}
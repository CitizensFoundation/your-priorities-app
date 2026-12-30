// Compiled by typecheck:backend, never run. Each negative check must produce a
// diagnostic or TypeScript reports an unused @ts-expect-error.
import { Op } from "sequelize";
import { DataTypes } from "../src/models/schema.js";
import type { BackendSequelize, Database } from "../src/models/types.js";
import type { SequelizeWorkflowStore } from "../src/liveWorkflows/store.js";
import type * as agentModels from "../src/agents/models/registry.js";

const category = { name: "Planning", description: "Public input" };
const badCategory = { ...category, this_id: 1 };
export async function checkWrites(db: Database) {
  db.Category.addHook("afterCreate", "verify", (category) => {
    category.description.toUpperCase();
    // @ts-expect-error a hook receives an instance of its own table
    category.counter_users;
  });
  const row = await db.Category.create(category);
  row.id.toFixed();
  await db.Category.create({ ...category, group_id: null });
  db.Category.build(category);
  await db.Category.findOrCreate({ where: { name: category.name }, defaults: category });
  await db.Audio.create({ ip_address: "", user_agent: "" });
  // @ts-expect-error description has no database default
  db.Category.build({ name: "Missing" });
  // @ts-expect-error a required insert cannot omit its values
  await db.Category.create();
  // @ts-expect-error required columns are also checked on bulk inserts
  await db.Category.bulkCreate([{ name: "Missing" }]);
  // @ts-expect-error a lookup does not guarantee the remaining creation fields
  await db.Category.findOrCreate({ where: { name: "Missing" } });
  // @ts-expect-error non-null columns cannot be cleared
  await db.Category.update({ name: null }, { where: { id: row.id } });
  // @ts-expect-error unrecognized foreign key
  await db.PostRevision.update({ this_id: 1 }, { where: { id: 1 } });
  // @ts-expect-error relationship creation also requires a payload
  await row.createPost();
  // @ts-expect-error constructors check variables
  new db.Category(badCategory);
  // @ts-expect-error setters check variables
  row.set(badCategory);
  // @ts-expect-error setAttributes also checks variables
  row.setAttributes(badCategory);
  // @ts-expect-error a stale key in a variable is still an invalid write
  await db.Category.create(badCategory);
  // @ts-expect-error invalid predicate even on an unscoped model
  await db.Post.unscoped().findAll({ where: { postId: 1 } });
  // @ts-expect-error counter assignment has the wrong type
  await db.Post.update({ counter_points: "two" }, { where: { id: 1 } });
  // @ts-expect-error generated mixins must also validate the creation shape
  await row.createPost({ name: "Missing" });
  await db.Category.findOrCreate({ where: category });
  // @ts-expect-error update does not accept stale keys from another row
  await db.Category.update(badCategory, { where: { id: 1 } });
  // @ts-expect-error upsert must check variables as well as object literals
  await db.Category.upsert(badCategory);
  // @ts-expect-error bulk writes must check variables
  await db.Category.bulkCreate([badCategory]);
  // @ts-expect-error wrong column in RETURNING
  await db.Category.update(category, { where: { id: 1 }, returning: ["bad"] });
  const [, full] = await db.Category.update(category, { where: { id: 1 }, returning: true });
  full[0].name;
  // @ts-expect-error invalid membership key
  await row.getPosts({ where: { author: 1 } });
  // @ts-expect-error nullable SQL data must be narrowed
  row.language.toUpperCase();
  // @ts-expect-error setting wrong data type
  row.set("description", 42);
  // @ts-expect-error wrong update key
  await row.update({ this_id: 4 });
  // @ts-expect-error typo in counter
  await db.Post.increment("counter_ponts", { where: { id: 1 } });
  // @ts-expect-error creating a record never joins its posts
  row.Posts;
  // @ts-expect-error a new row uses the same getter checks
  row.get("misspelled");
  // @ts-expect-error instance updates reject stale keys in variables
  await row.update(badCategory);
  // @ts-expect-error constructors must be given the required fields
  new db.Category();
  // @ts-expect-error a valid first row does not exempt the remaining rows
  await db.Category.bulkCreate([category, badCategory]);
  // @ts-expect-error stale keys in defaults
  await db.Category.findOrCreate({ where: { id: 1 }, defaults: badCategory });
  const posts = await row.getPosts({ attributes: ["id"] });
  // @ts-expect-error accessors return the requested projection
  posts[0].name;
  // @ts-expect-error accessors only allow columns of the target
  await row.getPosts({ attributes: ["bogus"] });
  const [, changed] = await db.Category.update({ name: "new" }, { where: { id: 1 }, returning: ["id"] });
  // @ts-expect-error a RETURNING list is a projection
  changed[0].description;
}

export async function checkJoins(db: Database) {
  // @ts-expect-error invalid association alias
  await db.Post.findAll({ include: [{ model: db.User, as: "Writer" }] });
  // @ts-expect-error aliases must match their target
  await db.Post.findAll({ include: [{ model: db.Group, as: "User" }] });
  // @ts-expect-error nested attributes come from the joined table
  await db.Post.findAll({ include: [{ model: db.User, attributes: ["post_id"] }] });
  // @ts-expect-error unknown nested alias
  await db.Post.findAll({ include: [{ model: db.Group, include: [{ association: "Ownerzzz" }] }] });
  // @ts-expect-error a misspelled include option must not fetch the full profile
  await db.Post.findOne({ include: [{ association: "User", atrributes: ["id"] }] });
  // @ts-expect-error unrelated model
  await db.User.findAll({ include: [{ model: db.BulkStatusDispatch }] });
  // @ts-expect-error named association must exist
  await db.Group.findAll({ include: [{ association: "GroupAdmis" }] });
  // @ts-expect-error synthetic response properties are not associations
  await db.Group.findAll({ include: [{ association: "CommunityLink" }] });
  // @ts-expect-error mismatched association filter
  await db.Post.findAll({ include: [{ model: db.User, where: { made_up: true } }] });
  db.Category.rawAttributes.name;
  // @ts-expect-error unknown column in metadata
  db.Category.rawAttributes.title;
  // @ts-expect-error invalid accessor in association metadata
  db.Post.associations.Writer;
  db.Post.scope("open");
  // @ts-expect-error scope belongs to a different model
  db.Post.scope("forSummary");
  // @ts-expect-error invalid source key for a belongsTo relation
  db.Post.belongsTo(db.User, { foreignKey: "usr_id" });
  // @ts-expect-error invalid target key for a hasMany relation
  db.Post.hasMany(db.Point, { foreignKey: "pst_id" });
  // @ts-expect-error unknown association during registration
  db.Post.belongsTo(db.User, { as: "Writer" });
  // @ts-expect-error wrong filter for an association identified by name
  await db.Post.findAll({ include: [{ association: "User", where: { notAField: "x" } }] });
  await db.Post.findOne({
    // @ts-expect-error nested filters check the target row
    include: [{ model: db.Group, include: [{ model: db.User, where: { notAField: "x" } }] }],
  });
  // @ts-expect-error multiple image associations require a name
  await db.Post.findAll({ include: [{ model: db.Image }] });
  // @ts-expect-error a post does not have an ordinary one-to-many image relationship
  db.Post.hasMany(db.Image, { as: "PostImages" });
  const [group] = await db.Group.findAll({ include: [db.Image] });
  group.Images?.[0].formats;
  // @ts-expect-error including Images does not also include GroupLogoImages
  group.GroupLogoImages;
}

export async function checkFilters(db: Database) {
  const wrong = { id: 1, typo: true };
  // @ts-expect-error a logical operator still filters the same table
  await db.Post.findAll({ where: { [Op.or]: [wrong] } });
  // @ts-expect-error an array is an implicit conjunction
  await db.Post.findAll({ where: [wrong] });
  // @ts-expect-error a nested condition belongs to the joined user
  await db.Post.findAll({ include: [{ association: "User", where: { [Op.and]: [wrong] } }] });
  // @ts-expect-error a numeric counter needs a numeric operand
  await db.Post.findAll({ where: { counter_points: "abc" } });
  // @ts-expect-error a numeric predicate is not a boolean
  await db.Post.findAll({ where: { deleted: { [Op.eq]: 123 } } });
  // @ts-expect-error arrays must also have the correct element type
  await db.Post.findAll({ where: { deleted: [1] } });
  // @ts-expect-error a counter must be numeric
  await db.Post.increment("description", { where: { id: 1 } });
  // @ts-expect-error undeclared field
  await db.User.findAll({ attributes: ["id", "passwrod"] });
  // @ts-expect-error wrong field in an exclusion list
  await db.User.findOne({ attributes: { exclude: ["passwrod"] } });
  // @ts-expect-error typo in a projection source
  await db.User.findAll({ attributes: [["misspelt", "name"]] });
  // @ts-expect-error bad sort column
  await db.Post.findAll({ order: [["post_idd", "ASC"]] });
  // @ts-expect-error incorrect where field
  await db.Category.findOne({ where: { name: "x", made_up: true } });
  // @ts-expect-error incorrect filter value
  await db.Category.findOne({ where: { deleted: 1234 } });
  // @ts-expect-error incorrect order direction
  await db.Category.findAll({ order: [["id", "DSEC"]] });
  // @ts-expect-error wrong alias in a joined sort
  await db.Post.findAll({ order: [[{ model: db.Image, as: "Bogus" }, "id", "desc"]] });
  // @ts-expect-error wrong target column in a joined sort
  await db.Post.findAll({ order: [[db.Group, "bogus", "desc"]] });
  // @ts-expect-error stale keys in a stored filter
  await db.Category.findAll({ where: badCategory });
  // @ts-expect-error count predicates check scalar types
  await db.Category.count({ where: { name: 1 } });
  // @ts-expect-error destroy predicates check variables
  await db.Category.destroy({ where: badCategory });
  // @ts-expect-error update predicates check variables
  await db.Category.update({ name: "New" }, { where: badCategory });
  // @ts-expect-error increment predicates check scalar types
  await db.Post.increment("counter_points", { where: { deleted: 123 } });
  // @ts-expect-error aggregation predicates check scalar types
  await db.Post.sum("counter_points", { where: { deleted: 123 } });
  const legacyRecipient = { ac_list_id: 1, sms: "test" };
  // @ts-expect-error phone numbers have no column on the standard list model
  await db.AcListUser.findOrCreate({ where: legacyRecipient, defaults: { ac_list_id: 1 } });
  // @ts-expect-error invalid where key when all creation fields are present
  await db.Category.findOrCreate({ where: badCategory });
  // @ts-expect-error wrong sort key when using a named association
  await db.Post.findAll({ order: [[db.Post.associations.PostImages, "bogus", "desc"]] });
  // @ts-expect-error wrong scalar type for a nested predicate
  await db.Post.findAll({ include: [{ association: "User", where: { name: 55 } }] });
  // @ts-expect-error incorrect count column
  await db.Post.findAndCountAll({ distinct: true, col: "boguz" });
  // @ts-expect-error incorrect grouping column
  await db.Post.findAll({ group: ["bogus"] });
}

export async function checkProjections(db: Database) {
  (await db.Post.findByPk(null, { rejectOnEmpty: true })) satisfies null;
  // @ts-expect-error a lookup needs a primary key argument
  await db.Post.findByPk();
  // @ts-expect-error a missing key never yields a row, even when rejectOnEmpty is set
  (await db.Post.findByPk(undefined, { rejectOnEmpty: true })).id;
  const category = await db.Category.findByPk(1, { rejectOnEmpty: true });
  const group = await db.Group.findByPk(category.group_id, { rejectOnEmpty: true });
  // @ts-expect-error a nullable foreign key still requires a null check
  group.name;
  // @ts-expect-error ID lookups do not accept filter objects
  await db.Post.findByPk({ id: 1 });
  const post = await db.Post.findByPk(1, {
    attributes: ["id", "name"],
    rejectOnEmpty: true,
    include: [
      { model: db.User, attributes: ["id"] },
      { model: db.Group, attributes: ["id"], include: [{ model: db.Community, attributes: ["name"] }] },
      { association: "PostHeaderImages", attributes: ["formats"] },
    ],
  });
  post.name.toUpperCase();
  // @ts-expect-error increment only accepts numeric columns
  await post.increment("description");
  await post.increment({ counter_points: 2 });
  await post.decrement(["counter_points", "counter_flags"]);
  // @ts-expect-error increment maps accept numeric amounts only
  await post.increment({ counter_points: "2" });
  const staleCounters = { counter_points: 1, counter_ponts: 1 };
  // @ts-expect-error unknown columns in an increment map stored in a variable
  await post.increment(staleCounters);
  // @ts-expect-error a text column cannot be used for a counter map
  await post.increment({ description: 1 });
  // @ts-expect-error decrement checks each column in a list
  await post.decrement(["name", "counter_points"]);
  post.getDataValue("id").toFixed();
  post.get("name").toUpperCase();
  post.User?.id.toFixed();
  post.Group?.Community?.name.toUpperCase();
  post.PostHeaderImages?.[0].formats?.toString();
  await post.update({ status: "published" });
  // @ts-expect-error unselected base field
  post.description;
  // @ts-expect-error dataValues only contains loaded fields
  post.dataValues.description;
  // @ts-expect-error getDataValue only reads loaded fields
  post.getDataValue("description");
  // @ts-expect-error get only reads loaded fields
  post.get("description");
  // @ts-expect-error serialized projection excludes unselected fields
  post.toJSON().description;
  post.simple().name.toUpperCase();
  // @ts-expect-error the summary needs a name and email as well as an ID
  post.User?.simple();
  // @ts-expect-error validation requires the password columns
  post.User?.validatePassword("example", () => {});
  // @ts-expect-error an included user is not a full user
  post.User?.encrypted_password;
  // @ts-expect-error nested projection
  post.Group?.Community?.configuration;
  post.get({ plain: true }).Group?.Community?.name.toUpperCase();
  post.toJSON().User?.id.toFixed();
  post.get("User")?.id.toFixed();
  // @ts-expect-error plain access to a single association returns data
  await post.get("User", { plain: true })?.save();
  post.dataValues.Group?.Community?.name.toUpperCase();
  // @ts-expect-error serialized associations do not carry Sequelize methods
  await post.toJSON().User?.save();
  // @ts-expect-error a plain joined record keeps the selected fields
  post.get({ plain: true }).User?.encrypted_password;
  // @ts-expect-error a named association has its own projection
  post.PostHeaderImages?.[0].user_id;
  // @ts-expect-error association was not joined
  post.Category;
  // @ts-expect-error nested association was not joined
  post.Group?.GroupAdmins;
  const whole = await db.User.findByPk(1, { rejectOnEmpty: true });
  // @ts-expect-error selecting every column does not join associations
  whole.GroupUsers;
  // @ts-expect-error an unknown column must not pass the getter
  whole.get("misspelled");
  // @ts-expect-error set preserves the projection
  post.set("name", "Updated").description;
  // @ts-expect-error setAttributes preserves the projection
  post.setAttributes({ name: "Updated" }).description;
  // @ts-expect-error reload does not promise to load missing fields
  (await post.reload()).description;
  // @ts-expect-error an increment preserves the projection
  (await post.increment("counter_points")).description;
  // @ts-expect-error a decrement preserves the projection
  (await post.decrement("counter_points")).description;
  // @ts-expect-error an instance update does not load other columns
  (await post.update({ name: "Updated" })).description;
  // @ts-expect-error saving a projection does not load other columns
  (await post.save()).description;
  const [person] = await db.User.findAll({ attributes: db.User.defaultAttributesWithSocialMediaPublic });
  // @ts-expect-error public profile does not include the password
  person.encrypted_password;
  const [renamed] = await db.Category.findAll({ raw: true, attributes: [["description", "text"]] });
  renamed.text.toUpperCase();
  // @ts-expect-error the source key was renamed by the query
  renamed.description;
  const [raw] = await db.Category.findAll({ raw: true, attributes: ["id"] });
  raw.id.toFixed();
  // @ts-expect-error raw rows have no Sequelize methods
  await raw.save();
  // @ts-expect-error raw projection
  raw.description;
}

export async function checkAgents(agent: typeof agentModels) {
  const [conversation] = await agent.YpWorkflowConversation.findAll({
    include: [{ association: "agentProduct", attributes: ["id"] }],
  });
  conversation.agentProduct?.id.toFixed();
  // @ts-expect-error case-sensitive aliases keep their target projection
  conversation.agentProduct?.name;
  await conversation.getAgentProductRuns();
  // @ts-expect-error Sequelize capitalizes the accessor
  await conversation.getagentProductRuns();
  // @ts-expect-error a single explicitly named association still requires its name
  await agent.YpAgentProductRun.findAll({ include: [agent.YpSubscription] });
  await agent.YpAgentProductRun.create({
    subscription_id: 1,
    workflow: { steps: [], currentStepIndex: 0 },
  });
  // @ts-expect-error a workflow is required
  await agent.YpAgentProductRun.create({ subscription_id: 1 });
  // @ts-expect-error this table stores end_time
  await agent.YpAgentProductRun.update({ completedAt: new Date() }, { where: { id: 1 } });
  // @ts-expect-error a conversation must belong to a user
  await agent.YpWorkflowConversation.create({ agentProductId: 1 });
  // @ts-expect-error the join is named Plan
  await agent.YpSubscription.findAll({ include: [{ association: "SubscriptionPlan" }] });
  const [subscription] = await agent.YpSubscription.findAll({ attributes: ["status"] });
  // @ts-expect-error subscription key was not selected
  subscription.agent_product_id;
}

export async function checkWorkflowStore(store: SequelizeWorkflowStore) {
  // @ts-expect-error events include a complete event envelope
  await store.Event.create({ groupId: 1, seq: 1, key: "one", data: { broken: true } });
  // @ts-expect-error composite key requires a document kind
  await store.Document.upsert({ groupId: 1, id: "a", data: {} });
  const [workspace] = await store.Workspace.findAll({ attributes: ["groupId"] });
  workspace.groupId.toFixed();
  // @ts-expect-error workspace state was not loaded
  workspace.data;
}

export function checkDefinition(connection: BackendSequelize) {
  const columns = {
    name: { type: DataTypes.STRING(64), allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: false },
    deleted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    language: DataTypes.STRING,
    icon_file_name: DataTypes.STRING,
  } as const;
  connection.define("Category", columns);
  const staleColumns = { ...columns, archived_name: DataTypes.TEXT };
  // @ts-expect-error prebuilt definitions must match the model too
  connection.define("Category", staleColumns);
  // @ts-expect-error a column definition cannot omit a non-generated field
  connection.define("Category", { name: columns.name });
  connection.define("Category", {
    ...columns,
    // @ts-expect-error wrong primitive in a column definition
    description: { type: DataTypes.INTEGER, allowNull: false },
  });
  // @ts-expect-error wrong nullability
  connection.define("Category", { ...columns, name: DataTypes.STRING });
  // @ts-expect-error a creation-optional non-null column needs a default
  connection.define("Category", { ...columns, deleted: { type: DataTypes.BOOLEAN, allowNull: false } });
  connection.define("Category", {
    ...columns,
    // @ts-expect-error invalid default value
    deleted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: "no" },
  });
  // @ts-expect-error an explicitly declared nullable user_id is not injected
  connection.define("AcListUser", {
    data: DataTypes.JSONB,
    ac_list_id: { type: DataTypes.INTEGER, allowNull: false },
  });
  // @ts-expect-error unknown membership table
  connection.model("GrupoUser");
  connection.model("GroupUser").findOrCreate({ where: { GroupId: 1, UserId: 2 } });
  // @ts-expect-error a membership needs the user as well as the group
  connection.model("GroupUser").findOrCreate({ where: { GroupId: 1 } });
  // @ts-expect-error Sequelize generated camel-case membership keys
  connection.model("DomainUser").findOne({ where: { domain_id: 1 } });
}

import type { OAuthKeys } from "./documents.js";
import type { LoginProvider } from "../httpTypes.js";
import { attachImage, lastImageUrl } from "./imageAssociations.js";
import type { BackendSequelize, ColumnTypes } from "./types.js";
import async from "async";
import log from "../utils/loggerTs.js";
import toJson from "../utils/to_json.js";
import parseDomain from "../utils/parse_domain.js";
import queue from "../services/workers/queue.cjs";

const checkValidKeys = (keys: OAuthKeys) => {
  return (
    keys.client_id &&
    keys.client_id != "" &&
    keys.client_id.length > 6 &&
    keys.client_secret &&
    keys.client_secret != ""
  );
};

export default function defineDomain(
  sequelize: BackendSequelize,
  DataTypes: ColumnTypes,
) {
  const Domain = sequelize.define(
    "Domain",
    {
      name: { type: DataTypes.STRING, allowNull: false },
      domain_name: { type: DataTypes.STRING, allowNull: false },
      access: { type: DataTypes.INTEGER, allowNull: false },
      deleted: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false,
      },
      default_locale: {
        type: DataTypes.STRING,
        allowNull: false,
      },
      description: DataTypes.TEXT,
      message_to_users: DataTypes.STRING,
      message_for_new_idea: DataTypes.STRING,
      ip_address: { type: DataTypes.STRING, allowNull: false },
      user_agent: { type: DataTypes.TEXT, allowNull: false },
      google_analytics_code: { type: DataTypes.STRING, allowNull: true },
      counter_communities: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_users: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_groups: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_points: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_posts: { type: DataTypes.INTEGER, defaultValue: 0 },
      counter_organizations: { type: DataTypes.INTEGER, defaultValue: 0 },
      only_admins_can_create_communities: {
        type: DataTypes.BOOLEAN,
        defaultValue: false,
      },
      theme_id: { type: DataTypes.INTEGER, defaultValue: null },
      other_social_media_info: DataTypes.JSONB,
      secret_api_keys: DataTypes.JSONB,
      public_api_keys: DataTypes.JSONB,
      info_texts: DataTypes.JSONB,
      configuration: DataTypes.JSONB,
      language: { type: DataTypes.STRING, allowNull: true },
      data: DataTypes.JSONB,
    },
    {
      underscored: true,

      tableName: "domains",

      timestamps: true,
      createdAt: "created_at",
      updatedAt: "updated_at",

      indexes: [
        {
          fields: ["id", "deleted"],
        },
        {
          name: "domains_idx_deleted_domain_name",
          fields: ["deleted", "domain_name"],
        },
      ],
    },
  );

  Domain.associate = (models) => {
    Domain.hasMany(models.Community, { foreignKey: "domain_id" });
    Domain.belongsToMany(models.Video, {
      as: "DomainLogoVideos",
      through: "DomainLogoVideo",
    });
    Domain.belongsToMany(models.Image, {
      as: "DomainLogoImages",
      through: "DomainLogoImage",
    });
    Domain.belongsToMany(models.Image, {
      as: "DomainHeaderImages",
      through: "DomainHeaderImage",
    });
    Domain.belongsToMany(models.User, { through: "DomainUser" });
    Domain.belongsToMany(models.User, {
      as: "DomainUsers",
      through: "DomainUser",
    });
    Domain.belongsToMany(models.User, {
      as: "DomainAdmins",
      through: "DomainAdmin",
    });
  };

  Domain.ACCESS_PUBLIC = 0;
  Domain.ACCESS_CLOSED = 1;
  Domain.ACCESS_SECRET = 2;

  Domain.defaultAttributesPublic = [
    "id",
    "name",
    "domain_name",
    "access",
    "deleted",
    "description",
    "default_locale",
    "message_to_users",
    "message_for_new_idea",
    "google_analytics_code",
    "counter_communities",
    "counter_users",
    "counter_groups",
    "counter_points",
    "counter_posts",
    "counter_organizations",
    "only_admins_can_create_communities",
    "theme_id",
    "other_social_media_info",
    "public_api_keys",
    "info_texts",
    "configuration",
  ];

  Domain.getLoginProviders = (req, domainIn, callback) => {
    const providers: LoginProvider[] = [];

    log.info(
      `-------------------> getLoginProviders Checking local keys for domain ${domainIn.id}`,
    );

    providers.push({
      name: "local-strategy",
      provider: "local",
      protocol: "local",
      strategyObject: "Strategy",
      strategyPackage: "passport-local",
      clientID: "false",
      clientSecret: "false",
      scope: [],
      fields: null,
      urlCallback:
        "http://localhost/callback/users/auth/local-strategy-1/callback",
    });

    async.eachSeries(
      [domainIn],
      (domain, seriesCallback) => {
        log.info(
          `================> Processing domain ${domain.id} ${
            process.env.STAGING_SETUP ? "staging" : "production"
          }`,
        );

        let callbackDomainName;
        if (process.env.STAGING_SETUP) {
          if (domain.domain_name === "betrireykjavik.is") {
            callbackDomainName = "betri." + domain.domain_name;
          } else if (domain.domain_name === "betraisland.is") {
            callbackDomainName = "betra." + domain.domain_name;
          } else if (domain.domain_name === "yrpri.org") {
            callbackDomainName = "beta." + domain.domain_name;
          } else {
            callbackDomainName = domain.domain_name;
          }
        } else {
          if (domain.domain_name === "forbrukerradet.no") {
            callbackDomainName = "mineideer." + domain.domain_name;
          } else if (domain.domain_name === "parliament.scot") {
            callbackDomainName = "engage." + domain.domain_name;
          } else if (domain.domain_name === "engage-southampton.ac.uk") {
            callbackDomainName = "scca-online." + domain.domain_name;
          } else if (domain.domain_name === "boliden.com") {
            callbackDomainName = "sidtjarn." + domain.domain_name;
          } else if (
            domain.domain_name === "multicitychallenge.org" &&
            process.env.US_CLUSTER != null
          ) {
            callbackDomainName = "ideas." + domain.domain_name;
          } else if (domain.domain_name === "multicitychallenge.org") {
            callbackDomainName = "yp." + domain.domain_name;
          } else if (domain.domain_name === "mycitychallenge.org") {
            callbackDomainName = "ideas." + domain.domain_name;
          } else if (domain.domain_name === "engagebritain.org") {
            callbackDomainName = "socialcare." + domain.domain_name;
          } else if (process.env.LOGIN_CALLBACK_CUSTOM_HOSTNAME) {
            log.info("Using custom login back name", {
              custom: process.env.LOGIN_CALLBACK_CUSTOM_HOSTNAME,
            });
            callbackDomainName =
              process.env.LOGIN_CALLBACK_CUSTOM_HOSTNAME +
              "." +
              domain.domain_name;
          } else {
            if (domain.domain_name === "betrireykjavik.is") {
              callbackDomainName = domain.domain_name;
            } else if (domain.domain_name === "betraisland.is") {
              callbackDomainName = domain.domain_name;
            } else {
              callbackDomainName = "login." + domain.domain_name;
            }
          }
        }

        log.info(`Checking facebook keys for domain ${domain.id}`);

        if (
          domain.secret_api_keys &&
          domain.secret_api_keys.facebook &&
          checkValidKeys(domain.secret_api_keys.facebook)
        ) {
          providers.push({
            name: "facebook-strategy-" + domain.id,
            provider: "facebook",
            protocol: "oauth2",
            strategyObject: "Strategy",
            strategyPackage: "passport-facebook",
            clientID: domain.secret_api_keys.facebook.client_id,
            clientSecret: domain.secret_api_keys.facebook.client_secret,
            scope: ["email"],
            fields: ["id", "displayName", "email"],
            // urlCallback     : 'http://fbtest.betrireykjavik.is:4242/api/users/auth/facebook/callback'
            urlCallback:
              "https://" +
              callbackDomainName +
              "/api/users/auth/facebook/callback",
          });
        }

        log.info(`Checking oidc keys for domain ${domain.id}`);
        //log.info(JSON.stringify(domain.secret_api_keys, null, 2));

        //callbackDomainName = "betrireykjavik.is";

        if (
          domain.secret_api_keys &&
          domain.secret_api_keys.oidc &&
          checkValidKeys(domain.secret_api_keys.oidc)
        ) {
          log.info(
            `---------------------> OIDC keys found for domain ${domain.id}`,
          );
          providers.push({
            name: "oidc-strategy-" + domain.id,
            provider: "oidc",
            protocol: "oidc",
            strategyObject: "Strategy",
            strategyPackage: "passport-openidconnect",
            clientID: domain.secret_api_keys.oidc.client_id,
            clientSecret: domain.secret_api_keys.oidc.client_secret,
            issuer: domain.secret_api_keys.oidc.issuer,
            authorizationURL: domain.secret_api_keys.oidc.authorizationURL,
            tokenURL: domain.secret_api_keys.oidc.tokenURL,
            userInfoURL: domain.secret_api_keys.oidc.userInfoURL,
            endSessionURL: domain.secret_api_keys.oidc.endSessionURL,
            callbackUrl:
              "https://" +
              callbackDomainName +
              "/api/users/auth/audkenni/callback",
            scope: ["openid"],
            urlCallback:
              "https://" +
              callbackDomainName +
              "/api/users/auth/audkenni/callback",
          });
        }

        if (
          domain.secret_api_keys &&
          domain.secret_api_keys.saml &&
          domain.secret_api_keys.saml.entryPoint &&
          domain.secret_api_keys.saml.entryPoint !== "" &&
          domain.secret_api_keys.saml.entryPoint.length > 6
        ) {
          const samlCallbackUrl =
            domain.secret_api_keys.saml.callbackUrl &&
            domain.secret_api_keys.saml.callbackUrl !== ""
              ? domain.secret_api_keys.saml.callbackUrl
              : "https://" + callbackDomainName + "/saml_assertion";
          const samlIssuer =
            domain.secret_api_keys.saml.issuer &&
            domain.secret_api_keys.saml.issuer !== ""
              ? domain.secret_api_keys.saml.issuer
              : samlCallbackUrl;

          providers.push({
            name: "saml-strategy-" + domain.id,
            provider: "saml",
            protocol: "saml",
            strategyObject: "Strategy",
            strategyPackage: "@node-saml/passport-saml",
            certInPemFormat: true,
            audience: req.hostname,
            issuer: samlIssuer,
            entryPoint: domain.secret_api_keys.saml.entryPoint,
            identifierFormat: domain.secret_api_keys.saml.identifierFormat
              ? domain.secret_api_keys.saml.identifierFormat
              : undefined,
            idpCert: domain.secret_api_keys.saml.cert
              ? domain.secret_api_keys.saml.cert
              : null,
            cert: domain.secret_api_keys.saml.cert
              ? domain.secret_api_keys.saml.cert
              : null,
            callbackUrl: samlCallbackUrl,
          });
        }
        seriesCallback();
      },
      (error) => {
        callback(error, providers);
      },
    );
  };

  Domain.getLoginHosts = (domain, done) => {
    done(null, ["127.0.0.1", "localhost", domain.domain_name]);
  };

  Domain.setYpDomain = async (req, _res, next) => {
    let domainName;
    const parsedDomain = parseDomain(req.headers.host ?? "localhost");
    if (parsedDomain && parsedDomain.domain) {
      if (parsedDomain.subdomain.indexOf(".") > -1) {
        let subdomain =
          parsedDomain.subdomain.split(".")[
            parsedDomain.subdomain.split(".").length - 1
          ];
        domainName =
          subdomain + "." + parsedDomain.domain + "." + parsedDomain.tld;
      } else {
        domainName = parsedDomain.domain + "." + parsedDomain.tld;
      }
    } else if (parsedDomain) {
      domainName = parsedDomain.tld;
    } else {
      domainName = "localhost";
    }

    try {
      const where = { domain_name: domainName };
      if (process.env.CREATE_NEW_DOMAINS_ON_DEMAND) {
        const [domain, created] = await Domain.findOrCreate({
          where,
          defaults: {
            access: Domain.ACCESS_PUBLIC,
            default_locale: "en",
            name: "New Domain",
            configuration: {},
            user_agent: req.useragent?.source ?? "",
            ip_address: req.clientIp ?? req.ip,
          },
        });
        if (created) {
          log.info("Domain Created", {
            domain: toJson(domain.simple()),
            context: "create",
          });
          queue.add(
            "process-similarities",
            { type: "update-collection", domainId: domain.id },
            "low",
          );
        }
        req.ypDomain = domain;
      } else {
        const domain = await Domain.findOne({ where });
        if (!domain) return next("Domain " + domainName + " not found");
        req.ypDomain = domain;
      }
      if (
        !["/auth", "/login", "/logout", "saml_assertion"].some((part) =>
          req.url.includes(part),
        )
      )
        return next();
      Domain.getLoginProviders(req, req.ypDomain, (error, providers) => {
        if (error) return next(error);
        req.ypDomain.loginProviders = providers;
        Domain.getLoginHosts(req.ypDomain, (error, hosts) => {
          if (error) return next(error);
          req.ypDomain.loginHosts = hosts;
          next();
        });
      });
    } catch (error) {
      next(error);
    }
  };

  Domain.extractDomain = (url) => {
    let domain, host, dot;
    domain = url.split(":")[0];
    if (!Domain.isIpAddress(domain)) {
      if ((domain.match(/./g) || []).length > 1) {
        dot = domain.indexOf(".");
        domain = domain.substring(dot + 1, domain.length);
      }
    }
    return domain;
  };

  Domain.extractHost = (url) => {
    let domain, host, dot;
    domain = url.split(":")[0];
    if (!Domain.isIpAddress(domain)) {
      if ((domain.match(/./g) || []).length > 1) {
        domain = url.split(":")[0];
        dot = domain.indexOf(".");
        host = domain.substring(0, dot);
        return host;
      }
    }
    return null;
  };

  Domain.isIpAddress = (domain) => {
    if (
      /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/.test(
        domain,
      )
    ) {
      return true;
    } else {
      return false;
    }
  };

  Domain.prototype.simple = function () {
    return { id: this.id, name: this.name, domain_name: this.domain_name };
  };

  Domain.prototype.ensureApiKeySetup = function () {
    if (!this.secret_api_keys) {
      this.secret_api_keys = {
        facebook: {},
        google: {},
        github: {},
        twitter: {},
      };
    }
  };

  Domain.prototype.setupLogoImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedLogoImageId,
      (image) => this.addDomainLogoImage(image),
      done,
    );
  };

  Domain.prototype.setupHeaderImage = function (body, done) {
    attachImage(
      sequelize.models.Image,
      body.uploadedHeaderImageId,
      (image) => this.addDomainHeaderImage(image),
      done,
    );
  };

  Domain.prototype.getImageFormatUrl = function (formatId) {
    return lastImageUrl(this.DomainLogoImages, formatId);
  };

  Domain.prototype.setupImages = function (body, done) {
    async.parallel<void, unknown>(
      [
        (next) => this.setupLogoImage(body, next),
        (next) => this.setupHeaderImage(body, next),
      ],
      (error) => done(error),
    );
  };

  return Domain;
}

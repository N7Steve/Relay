require "test_helper"

class ApplicationHelperTest < ActionView::TestCase
  test "#plan_nav_item stays hidden in this fork" do
    assert_nil plan_nav_item
  end

  test "#icon normalizes icon names to lowercase" do
    capture = []

    singleton_class.send(:define_method, :lucide_icon) do |key, **opts|
      capture << [ key, opts ]
      "<svg></svg>".html_safe
    end

    icon("Key")

    assert_equal "key", capture.first.first
  ensure
    singleton_class.send(:remove_method, :lucide_icon) if singleton_class.method_defined?(:lucide_icon)
  end

  test "#icon falls back when lucide icon is unknown" do
    calls = []

    singleton_class.send(:define_method, :lucide_icon) do |key, **_opts|
      calls << key
      raise ArgumentError, "Unknown icon #{key}" if key == "not-a-real-icon"

      "<svg></svg>".html_safe
    end

    result = icon("not-a-real-icon")

    assert_equal [ "not-a-real-icon", "key" ], calls
    assert_equal "<svg></svg>", result
  ensure
    singleton_class.send(:remove_method, :lucide_icon) if singleton_class.method_defined?(:lucide_icon)
  end

  test "#icon draws library icons lucide-rails lacks from the web build geometry" do
    LucideIcons.stubs(:library_nodes).returns(
      "broccoli" => [ [ "path", { "d" => "M10 13a3 3 0 0 1-2.1-5.1" } ], [ "script", { "src" => "x" } ] ]
    )

    result = icon("broccoli")

    assert_includes result, %(<path d="M10 13a3 3 0 0 1-2.1-5.1"/>)
    assert_includes result, "w-5 h-5"
    assert_not_includes result, "script"
  end

  test "#title(page_title)" do
    title("Test Title")
    assert_equal "Test Title", content_for(:title)
  end

  test "#header_title(page_title)" do
    header_title("Test Header Title")
    assert_equal "Test Header Title", content_for(:header_title)
  end

  test "#sidekiq_web_available? returns true when the route is mounted" do
    named_routes = Struct.new(:defined) do
      def route_defined?(name)
        defined.fetch(name)
      end
    end

    Rails.application.routes.stub(:named_routes, named_routes.new({ sidekiq_web_path: true })) do
      assert sidekiq_web_available?
    end
  end

  test "#sidekiq_web_available? returns false when the route is unavailable" do
    named_routes = Struct.new(:defined) do
      def route_defined?(name)
        defined.fetch(name, false)
      end
    end

    Rails.application.routes.stub(:named_routes, named_routes.new({})) do
      assert_not sidekiq_web_available?
    end
  end

  test "#sidekiq_web_available? returns true when only the url helper is defined" do
    named_routes = Struct.new(:defined) do
      def route_defined?(name)
        defined.fetch(name, false)
      end
    end

    Rails.application.routes.stub(:named_routes, named_routes.new({ sidekiq_web_url: true })) do
      assert sidekiq_web_available?
    end
  end

  def setup
    @account1 = Account.new(currency: "USD", balance: 1)
    @account2 = Account.new(currency: "USD", balance: 2)
    @account3 = Account.new(currency: "EUR", balance: -7)
  end

  test "#styled_form_with keeps a field's help_text when the field has no label" do
    html = styled_form_with(url: "/", scope: :account) do |form|
      form.text_field :name, label: false, help_text: "Shown to everyone in the family"
    end

    fragment = Nokogiri::HTML.fragment(html)
    assert_equal "Shown to everyone in the family", fragment.at("p#account_name_help_text")&.text
    assert_equal "account_name_help_text", fragment.at("input[name='account[name]']")["aria-describedby"]
  end

  test "#totals_by_currency(collection: collection, money_method: money_method)" do
    assert_equal "$3.00", totals_by_currency(collection: [ @account1, @account2 ], money_method: :balance_money)
    assert_equal "$3.00 | -€7.00", totals_by_currency(collection: [ @account1, @account2, @account3 ], money_method: :balance_money)
    assert_equal "", totals_by_currency(collection: [], money_method: :balance_money)
    assert_equal "$0.00", totals_by_currency(collection: [ Account.new(currency: "USD", balance: 0) ], money_method: :balance_money)
    assert_equal "-$3.00 | €7.00", totals_by_currency(collection: [ @account1, @account2, @account3 ], money_method: :balance_money, negate: true)
  end

  test "#currency_picker_options_for_family returns enabled family currencies" do
    family = families(:dylan_family)
    family.update!(currency: "SGD", enabled_currencies: [ "USD" ])

    assert_equal [ "SGD", "USD" ], currency_picker_options_for_family(family)
  end

  test "#currency_picker_options_for_family keeps selected legacy currency visible" do
    family = families(:dylan_family)
    family.update!(currency: "SGD", enabled_currencies: [ "USD" ])

    assert_equal [ "SGD", "USD", "EUR" ], currency_picker_options_for_family(family, extra: "EUR")
  end

  test "#theme_root_attributes keeps the Relay palette and maps web-only themes to their base mode" do
    assert_equal({ "data-theme" => "dark", "data-palette" => "relay", "data-theme-user-preference-value" => "relay" }, theme_root_attributes("relay"))
    assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => "ilos" }, theme_root_attributes("ilos"))
    assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => "grafito" }, theme_root_attributes("grafito"))
    assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => "aurora" }, theme_root_attributes("aurora"))
    assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => "ocaso" }, theme_root_attributes("ocaso"))
    assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => "malva" }, theme_root_attributes("malva"))
    %w[medianoche abisal boreal nebulosa].each do |theme|
      assert_equal({ "data-theme" => "dark", "data-theme-user-preference-value" => theme }, theme_root_attributes(theme))
    end
    assert_equal({ "data-theme" => "system", "data-theme-user-preference-value" => "system" }, theme_root_attributes(nil))
  end
end

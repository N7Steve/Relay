# Reads retired theme values (User::LEGACY_THEMES) as the theme that replaced
# them, both from the database and on assignment, so every reader, validation
# and serializer only sees current themes without migrating stored rows.
class User::ThemeType < ActiveRecord::Type::String
  # A stored "system" read as "light" is not a change: saving other fields
  # leaves the column alone, so nothing is rewritten behind the user's back.
  def changed_in_place?(raw_old_value, new_value)
    new_value.is_a?(::String) && cast(raw_old_value) != new_value
  end

  private
    def cast_value(value)
      theme = super
      User::LEGACY_THEMES.fetch(theme, theme)
    end
end
